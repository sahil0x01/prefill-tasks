//! How much each person stores in Tasks, kept in step with the account service.
//!
//! Tasks keeps no usage counter of its own: what it stores for someone is the sum of their
//! records' and files' sizes, read from the tables themselves. Every write follows the same
//! steps, so the account-wide count stays right:
//!
//! 1. Take this person's lock (a Postgres advisory lock, held to the end of the transaction),
//!    so their writes here happen one at a time and a reconciliation can't read half of one.
//! 2. Work out how many bytes the write adds or frees.
//! 3. Growing: reserve the extra bytes with the account service *before* writing. It refuses
//!    when the plan is full, and nothing is written.
//! 4. Write and commit. If that fails after a reservation, the reservation is given back.
//! 5. Shrinking: release the freed bytes *after* the commit. A release that fails is retried
//!    by the reconciliation, which sends the exact total.

use std::{collections::HashSet, sync::Mutex, time::Duration};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Serialize;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{
    accounts::{db_error, Usage},
    blobs,
    util::{ApiError, Done},
    AppState,
};

/// People whose count may be off (a release failed). Reconciled first.
#[derive(Default)]
pub struct Drift(Mutex<HashSet<Uuid>>);

impl Drift {
    pub fn mark(&self, user: Uuid) {
        self.0.lock().unwrap().insert(user);
    }
    fn take(&self) -> HashSet<Uuid> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

/// Serialise this person's writes until the transaction ends.
pub async fn lock_user(tx: &mut Transaction<'_, Postgres>, user: Uuid) -> Result<(), ApiError> {
    // Two 32-bit halves of the id, so different people almost never share a lock.
    let b = user.as_bytes();
    let hi = i32::from_be_bytes([b[0], b[1], b[2], b[3]]) ^ i32::from_be_bytes([b[8], b[9], b[10], b[11]]);
    let lo = i32::from_be_bytes([b[4], b[5], b[6], b[7]]) ^ i32::from_be_bytes([b[12], b[13], b[14], b[15]]);
    sqlx::query("SELECT pg_advisory_xact_lock($1, $2)")
        .bind(hi)
        .bind(lo)
        .execute(&mut **tx)
        .await
        .map_err(db_error)?;
    Ok(())
}

/// Everything Tasks stores for this person: live records plus files, including uploads
/// that are reserved but not yet confirmed (they hold their room until they are dropped).
pub async fn stored_bytes<'e, E: sqlx::PgExecutor<'e>>(db: E, user: Uuid) -> Result<i64, ApiError> {
    sqlx::query_scalar(
        "SELECT (SELECT COALESCE(SUM(octet_length(ciphertext)), 0) FROM records WHERE user_id = $1 AND NOT deleted)::BIGINT
              + (SELECT COALESCE(SUM(size), 0) FROM blobs WHERE user_id = $1)::BIGINT",
    )
    .bind(user)
    .fetch_one(db)
    .await
    .map_err(db_error)
}

/// Step 3: claim room for a write that grows what this person stores.
pub async fn reserve(state: &AppState, user: Uuid, delta: i64) -> Result<Option<Usage>, ApiError> {
    if delta <= 0 {
        return Ok(None);
    }
    state.accounts.reserve(user, delta).await.map(Some)
}

/// Step 4, on failure: give back a reservation whose write didn't happen.
pub fn undo_reserve(state: &AppState, user: Uuid, delta: i64) {
    if delta > 0 {
        give_back(state, user, delta);
    }
}

/// Step 5: free the room a committed write no longer uses. Never fails the request; a
/// release that doesn't go through is fixed by the next reconciliation.
pub async fn release(state: &AppState, user: Uuid, freed: i64) -> Option<Usage> {
    if freed <= 0 {
        return None;
    }
    match state.accounts.release(user, freed).await {
        Ok(u) => Some(u),
        Err(_) => {
            state.drift.mark(user);
            None
        }
    }
}

fn give_back(state: &AppState, user: Uuid, bytes: i64) {
    let state = state.clone();
    tokio::spawn(async move {
        if state.accounts.release(user, bytes).await.is_err() {
            state.drift.mark(user);
        }
    });
}

/// Send exact totals for people whose count may be off and for everyone who wrote
/// recently. Each total is read under the person's lock, so no write is half counted.
pub async fn reconcile(state: &AppState, active_within: Duration) -> anyhow::Result<usize> {
    let mut users = state.drift.take();
    let recent: Vec<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM records WHERE updated_at > now() - make_interval(secs => $1)
         UNION SELECT user_id FROM blobs WHERE created_at > now() - make_interval(secs => $1)",
    )
    .bind(active_within.as_secs_f64())
    .fetch_all(&state.db)
    .await?;
    users.extend(recent);
    let mut sent = 0;
    for user in users {
        if send_total(state, user).await.is_ok() {
            sent += 1;
        } else {
            state.drift.mark(user);
        }
    }
    Ok(sent)
}

pub async fn send_total(state: &AppState, user: Uuid) -> Result<Usage, ApiError> {
    let mut tx = state.db.begin().await.map_err(db_error)?;
    lock_user(&mut tx, user).await?;
    let total = stored_bytes(&mut *tx, user).await?;
    // The lock is still held while the total is sent, so a write can't land in between.
    let usage = state.accounts.set_total(user, total).await;
    tx.commit().await.map_err(db_error)?;
    usage
}

// ── Called by the account service (private network, internal secret) ──────────

#[derive(Serialize)]
pub struct Bytes {
    bytes: i64,
}

fn internal(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    if state.accounts.is_internal(headers) {
        Ok(())
    } else {
        Err(ApiError(StatusCode::UNAUTHORIZED, "unauthorized"))
    }
}

/// What Tasks stores for one person, for the account service's own checks.
pub async fn internal_usage(State(state): State<AppState>, headers: HeaderMap, Path(user): Path<Uuid>) -> Result<Json<Bytes>, ApiError> {
    internal(&state, &headers)?;
    Ok(Json(Bytes { bytes: stored_bytes(&state.db, user).await? }))
}

/// The account is being deleted: remove every file, then every record. Safe to repeat.
pub async fn internal_purge(State(state): State<AppState>, headers: HeaderMap, Path(user): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    internal(&state, &headers)?;
    blobs::purge_user(&state, user).await?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    lock_user(&mut tx, user).await?;
    for table in ["blobs", "reminders", "push_subscriptions", "records"] {
        // Safe: the table names are fixed above.
        sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM {table} WHERE user_id = $1")))
            .bind(user)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    tracing::info!("purged a deleted account");
    Ok(Json(Done { ok: true }))
}

/// Run the reconciliation every hour.
pub fn spawn_reconciler(state: AppState) {
    tokio::spawn(async move {
        let every = Duration::from_secs(60 * 60);
        let mut tick = tokio::time::interval(every);
        loop {
            tick.tick().await;
            // A little overlap with the previous run, so nobody falls between two runs.
            match reconcile(&state, every + Duration::from_secs(10 * 60)).await {
                Ok(0) => {}
                Ok(n) => tracing::info!(people = n, "usage totals sent to the account service"),
                Err(e) => tracing::error!(error = %e, "usage reconciliation failed"),
            }
        }
    });
}
