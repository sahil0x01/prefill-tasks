//! Large encrypted files in object storage.
//!
//! The browser encrypts a file and uploads the ciphertext straight to the bucket with a signed
//! URL from here. The server never sees the bytes or what the file is. It keeps a ledger of
//! sizes, so a file counts against the plan from the moment it is reserved, and it deletes the
//! object when the browser says the file is gone (or when an upload is never finished).

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{self, db_error},
    records::check_can_write,
    usage,
    s3::ObjectStore,
    util::{ApiError, Done},
    AppState,
};

/// Most ciphertext one file may be (a 100 MiB file plus its per-chunk overhead).
pub const MAX_BLOB_BYTES: i64 = 104 * 1024 * 1024;
/// An upload that is not confirmed within this long is thrown away.
const PENDING_MINUTES: i32 = 60;

const NOT_CONFIGURED: ApiError = ApiError(StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable");

fn key(user: Uuid, id: Uuid) -> String {
    format!("{user}/{id}")
}

fn store(state: &AppState) -> Result<&ObjectStore, ApiError> {
    state.store.as_deref().ok_or(NOT_CONFIGURED)
}

fn storage_error(e: anyhow::Error) -> ApiError {
    tracing::error!(error = %e, "object storage call failed");
    ApiError(StatusCode::BAD_GATEWAY, "storage_error")
}

#[derive(Serialize)]
pub struct Info {
    enabled: bool,
    max_bytes: i64,
}

pub async fn info(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Info>, ApiError> {
    accounts::session_user(&state, &headers).await?;
    Ok(Json(Info { enabled: state.store.is_some(), max_bytes: MAX_BLOB_BYTES }))
}

#[derive(Deserialize)]
pub struct Reserve {
    id: Uuid,
    size: i64,
}

#[derive(Serialize)]
pub struct UrlOut {
    url: String,
}

/// Reserve room for a file and get a URL to upload it to.
pub async fn reserve(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Reserve>) -> Result<Json<UrlOut>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    check_can_write(&state, &user)?;
    let store = store(&state)?;
    if req.size < 1 || req.size > MAX_BLOB_BYTES {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_blob"));
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user.id).await?;
    let old: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2 FOR UPDATE")
        .bind(user.id)
        .bind(req.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    let old_size = match old {
        Some((_, true)) => return Err(ApiError(StatusCode::CONFLICT, "blob_exists")),
        Some((size, false)) => size,
        None => 0,
    };
    let delta = req.size - old_size;
    // The file counts against the plan from the moment it is reserved.
    usage::reserve(&state, user.id, delta).await?;
    let written = async {
        sqlx::query(
            "INSERT INTO blobs (user_id, id, size) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, id) DO UPDATE SET size = EXCLUDED.size, created_at = now()",
        )
        .bind(user.id)
        .bind(req.id)
        .bind(req.size)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }
    .await;
    if let Err(e) = written {
        usage::undo_reserve(&state, user.id, delta).await;
        return Err(db_error(e));
    }
    usage::release(&state, user.id, -delta).await;
    Ok(Json(UrlOut { url: store.upload_url(&key(user.id, req.id), req.size as u64) }))
}

/// Confirm an upload: the object must be there at exactly the size that was reserved.
pub async fn commit(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let store = store(&state)?;
    let row: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(db_error)?;
    let Some((size, committed)) = row else {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    };
    if committed {
        return Ok(Json(Done { ok: true }));
    }
    match store.size(&key(user.id, id)).await.map_err(storage_error)? {
        Some(n) if n as i64 == size => {}
        _ => return Err(ApiError(StatusCode::BAD_REQUEST, "upload_incomplete")),
    }
    sqlx::query("UPDATE blobs SET committed = true WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

/// A short-lived URL to download one of your files from.
pub async fn download(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<UrlOut>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let store = store(&state)?;
    let found: Option<bool> = sqlx::query_scalar("SELECT committed FROM blobs WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(db_error)?;
    match found {
        Some(true) => Ok(Json(UrlOut { url: store.download_url(&key(user.id, id)) })),
        _ => Err(ApiError(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// Free a file's space. Deleting one that is already gone is fine.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let store = store(&state)?;
    // Object first: if the bucket is down the row stays, and the delete can be tried again.
    store.delete(&key(user.id, id)).await.map_err(storage_error)?;
    release(&state, user.id, id).await?;
    Ok(Json(Done { ok: true }))
}

/// Drop a blob's ledger row and give its bytes back.
async fn release(state: &AppState, user: Uuid, id: Uuid) -> Result<(), ApiError> {
    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user).await?;
    let size: Option<i64> = sqlx::query_scalar("DELETE FROM blobs WHERE user_id = $1 AND id = $2 RETURNING size")
        .bind(user)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    if let Some(size) = size {
        usage::release(state, user, size).await;
    }
    Ok(())
}

/// When an account is deleted: remove every one of its objects. Errors stop the purge, so it can be retried.
pub async fn purge_user(state: &AppState, user: Uuid) -> Result<(), ApiError> {
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM blobs WHERE user_id = $1")
        .bind(user)
        .fetch_all(&state.db)
        .await
        .map_err(db_error)?;
    if ids.is_empty() {
        return Ok(());
    }
    let store = store(state)?;
    for id in ids {
        store.delete(&key(user, id)).await.map_err(storage_error)?;
    }
    Ok(())
}

/// Throw away uploads that were reserved but never confirmed.
pub async fn reap_pending(state: &AppState, store: &ObjectStore) -> anyhow::Result<u64> {
    let stale: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT user_id, id FROM blobs WHERE NOT committed AND created_at < now() - make_interval(mins => $1)",
    )
    .bind(PENDING_MINUTES)
    .fetch_all(&state.db)
    .await?;
    let mut n = 0;
    for (user, id) in stale {
        // One object that won't go must not hold up the rest; it is tried again next time.
        if let Err(e) = store.delete(&key(user, id)).await {
            tracing::warn!(error = %e, "could not remove an unfinished upload, will retry");
            continue;
        }
        if release(state, user, id).await.is_ok() {
            n += 1;
        }
    }
    Ok(n)
}
