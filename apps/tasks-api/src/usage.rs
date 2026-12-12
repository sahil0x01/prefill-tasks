//! How much each person stores in Tasks, kept in step with the shared prefill account service.
//!
//! The plan's storage limit covers every prefill app together, so only the account service can
//! enforce it. Tasks keeps no counter of its own: what it stores for someone is the sum of their
//! records' and files' sizes, read from the tables themselves. Every write follows the same
//! steps, the same ones Notes and Journal follow:
//!
//! 1. Take this person's lock (their `members` row, held to the end of the transaction), so
//!    their writes here happen one at a time and each sees the last one's sizes.
//! 2. Work out how many bytes the write adds or frees.
//! 3. Growing: reserve the extra bytes with the account service *before* writing. It refuses
//!    with 413 `storage_full` when the plan is full across every app, and nothing is written.
//! 4. Write and commit. If that fails after a reservation, the reservation is given back.
//! 5. Shrinking: give the freed bytes back *after* the commit.
//!
//! A give-back that fails (the account service is down) only leaves the count too high, which
//! refuses and never loses. The hourly recount sends what Tasks really stores for everyone,
//! which fixes it.

use std::time::Duration;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use prefill_account::Purge;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    accounts::{db_error, Usage},
    blobs,
    util::{ApiError, Done},
    AppState,
};

/// Serialise this person's writes until the transaction ends, adding their row on first use.
pub async fn lock_user(tx: &mut Transaction<'_, Postgres>, user: Uuid) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO members (user_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(&mut **tx)
        .await
        .map_err(db_error)?;
    sqlx::query("SELECT 1 FROM members WHERE user_id = $1 FOR UPDATE")
        .bind(user)
        .execute(&mut **tx)
        .await
        .map_err(db_error)?;
    Ok(())
}

/// Everything Tasks stores for this person: live records plus files, including uploads
/// that are reserved but not yet confirmed (they hold their room until they are dropped).
#[cfg(test)]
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
    // One id per change, so the library's retry after a lost reply counts once.
    Ok(Some(state.accounts.reserve(user, delta, Uuid::new_v4()).await?))
}

/// Step 4, on failure: give back a reservation whose write didn't happen.
pub async fn undo_reserve(state: &AppState, user: Uuid, delta: i64) {
    if delta > 0 {
        release(state, user, delta).await;
    }
}

/// Step 5: free the room a committed write no longer uses. Never fails the request; a
/// give-back that doesn't go through is fixed by the hourly recount.
pub async fn release(state: &AppState, user: Uuid, freed: i64) -> Option<Usage> {
    if freed <= 0 {
        return None;
    }
    match state.accounts.release(user, freed).await {
        Ok(u) => Some(u),
        Err(e) => {
            tracing::warn!(%user, freed, error = ?e, "could not give storage back; the recount will");
            None
        }
    }
}

/// What Tasks stores for everyone who has used it.
pub async fn totals(db: &PgPool) -> anyhow::Result<Vec<(Uuid, i64)>> {
    Ok(sqlx::query_as(
        "SELECT m.user_id,
                (COALESCE((SELECT sum(octet_length(ciphertext)) FROM records r WHERE r.user_id = m.user_id AND NOT r.deleted), 0)
               + COALESCE((SELECT sum(size) FROM blobs b WHERE b.user_id = m.user_id), 0))::BIGINT
         FROM members m",
    )
    .fetch_all(db)
    .await?)
}

/// Send the account service what Tasks really stores, which fixes any drift. The service
/// leaves alone any count that changed in the last few minutes, so a write in flight is never
/// undone. Returns how many counts were wrong and fixed.
pub async fn recount(state: &AppState) -> anyhow::Result<u64> {
    let totals = totals(&state.db).await?;
    state.accounts.recount(&totals).await.map_err(|e| anyhow::anyhow!("recount refused: {e:?}"))
}

// ── Called by the account service (private network, internal token) ──────────

/// The account is being deleted: remove every file, then every record. Safe to repeat.
pub async fn internal_purge(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Purge>) -> Result<Json<Done>, ApiError> {
    if !state.accounts.is_internal(&headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let user = req.user_id;
    // Files first: if the bucket is down, the rows stay and the account service tries again.
    blobs::purge_user(&state, user).await?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    lock_user(&mut tx, user).await?;
    for table in ["blobs", "reminders", "push_subscriptions", "records", "members"] {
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

/// Run the recount every hour.
pub fn spawn_reconciler(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            tick.tick().await;
            match recount(&state).await {
                Ok(0) => {}
                Ok(n) => tracing::warn!(fixed = n, "storage counts drifted and were fixed"),
                Err(e) => tracing::error!(error = %e, "storage recount failed"),
            }
        }
    });
}
