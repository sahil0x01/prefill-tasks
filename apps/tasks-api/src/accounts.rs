//! Who is calling: asked of the shared prefill account service.
//!
//! Tasks keeps no accounts, passwords, sessions or plans of its own. One prefill account
//! signs in to every prefill app, and one plan covers them all. The browser's `session`
//! cookie is set by the account service for the whole prefill domain; this API reads it
//! from each request and asks the account service, over the private network, whose it is.
//! Answers are kept for a short while so a burst of saves is one lookup, not hundreds.
//!
//! The account service's internal call (until its client crate is published):
//!
//! ```text
//! GET {ACCOUNTS_URL}/internal/session
//! Authorization: Bearer {ACCOUNTS_INTERNAL_SECRET}
//! X-Session-Token: <the session cookie's value>
//!
//! 200 {"user": {"id": "<uuid>", "email_verified": true},
//!      "plan": {"id": "free", "storage_limit_bytes": 104857600}}
//! 401 when the session is unknown or expired
//! ```
//!
//! Storage. One plan covers every prefill app, so the limit is account-wide and only the
//! account service can enforce it. Tasks keeps no counter: before a write that grows what a
//! person stores it *reserves* the extra bytes there (refused with 402 when the account is
//! full), and after a write that shrinks it *releases* them. An hourly reconciliation sends
//! the exact total Tasks holds for each recently active person, so a lost release can't
//! leave the count wrong for long.
//!
//! ```text
//! POST {ACCOUNTS_URL}/internal/usage/reserve  {"user_id", "product": "tasks", "delta_bytes": N}
//!      200 {"used_bytes", "limit_bytes"}   402 {"error": "storage_full"}
//! POST {ACCOUNTS_URL}/internal/usage/release  {"user_id", "product": "tasks", "delta_bytes": N}
//!      200 {"used_bytes", "limit_bytes"}
//! PUT  {ACCOUNTS_URL}/internal/usage/{user_id}/tasks  {"bytes": total}
//!      200 {"used_bytes", "limit_bytes"}
//! ```

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::http::{header, HeaderMap, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{util::ApiError, AppState};

/// The cookie the account service sets. The same name in every prefill app.
const COOKIE: &str = "session";
/// How long a confirmed session is trusted before asking again. A sign-out elsewhere
/// reaches Tasks within this long.
const FRESH_FOR: Duration = Duration::from_secs(30);
const TIMEOUT: Duration = Duration::from_secs(5);

/// The signed-in person, as the account service describes them.
#[derive(Clone, Debug)]
pub struct Identity {
    pub id: Uuid,
    pub email_verified: bool,
    /// What the person's prefill plan lets them store, across every prefill app. For
    /// display only: the account service checks every reservation against it.
    pub storage_limit_bytes: i64,
}

#[derive(Deserialize)]
struct SessionUser {
    id: Uuid,
    email_verified: bool,
}

#[derive(Deserialize)]
struct SessionPlan {
    storage_limit_bytes: i64,
}

#[derive(Deserialize)]
struct SessionOut {
    user: SessionUser,
    plan: SessionPlan,
}

pub struct Accounts {
    base: String,
    secret: String,
    http: reqwest::Client,
    /// SHA-256 of the session token, so the raw token isn't kept in memory longer than a request.
    cache: Mutex<HashMap<[u8; 32], (Instant, Identity)>>,
}

impl Accounts {
    pub fn from_env() -> anyhow::Result<Self> {
        let base = std::env::var("ACCOUNTS_URL").unwrap_or_default().trim_end_matches('/').to_owned();
        anyhow::ensure!(
            base.starts_with("http://") || base.starts_with("https://"),
            "ACCOUNTS_URL must be the account service's internal address, e.g. http://accounts-api:8080"
        );
        let secret = std::env::var("ACCOUNTS_INTERNAL_SECRET").unwrap_or_default();
        anyhow::ensure!(
            secret.len() >= 32,
            "ACCOUNTS_INTERNAL_SECRET must be the account service's internal secret (32+ characters)"
        );
        Ok(Self::new(base, secret))
    }

    pub fn new(base: String, secret: String) -> Self {
        let http = reqwest::Client::builder().timeout(TIMEOUT).build().expect("http client");
        Self { base, secret, http, cache: Mutex::new(HashMap::new()) }
    }

    /// The person behind a session token, or None if the account service doesn't know it.
    pub async fn identify(&self, token: &str) -> Result<Option<Identity>, ApiError> {
        let key: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        let now = Instant::now();
        if let Some((at, who)) = self.cache.lock().unwrap().get(&key) {
            if now.duration_since(*at) < FRESH_FOR {
                return Ok(Some(who.clone()));
            }
        }
        let res = self
            .http
            .get(format!("{}/internal/session", self.base))
            .bearer_auth(&self.secret)
            .header("x-session-token", token)
            .send()
            .await
            .map_err(unavailable)?;
        if res.status() == reqwest::StatusCode::UNAUTHORIZED {
            self.cache.lock().unwrap().remove(&key);
            return Ok(None);
        }
        if !res.status().is_success() {
            tracing::error!(status = %res.status(), "account service refused the session check");
            return Err(UNAVAILABLE);
        }
        let out: SessionOut = res.json().await.map_err(unavailable)?;
        let who = Identity {
            id: out.user.id,
            email_verified: out.user.email_verified,
            storage_limit_bytes: out.plan.storage_limit_bytes,
        };
        let mut cache = self.cache.lock().unwrap();
        if cache.len() > 10_000 {
            cache.retain(|_, (at, _)| now.duration_since(*at) < FRESH_FOR);
        }
        cache.insert(key, (now, who.clone()));
        Ok(Some(who))
    }

    /// For the account service calling us: is this its internal secret?
    pub fn is_internal(&self, headers: &HeaderMap) -> bool {
        let given = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or("");
        crate::util::ct_eq(given.as_bytes(), self.secret.as_bytes())
    }
}

/// This product's name in the account service's usage ledger.
pub const PRODUCT: &str = "tasks";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Usage {
    /// Everything the person stores across prefill, after this change.
    pub used_bytes: i64,
    pub limit_bytes: i64,
}

#[derive(Serialize)]
struct Delta<'a> {
    user_id: Uuid,
    product: &'a str,
    delta_bytes: i64,
}

#[derive(Serialize)]
struct Total {
    bytes: i64,
}

#[derive(Deserialize)]
struct ErrorOut {
    error: String,
}

impl Accounts {
    /// Claim `bytes` more for this person, or `storage_full` if their plan has no room.
    pub async fn reserve(&self, user: Uuid, bytes: i64) -> Result<Usage, ApiError> {
        debug_assert!(bytes > 0);
        let res = self
            .http
            .post(format!("{}/internal/usage/reserve", self.base))
            .bearer_auth(&self.secret)
            .json(&Delta { user_id: user, product: PRODUCT, delta_bytes: bytes })
            .send()
            .await
            .map_err(unavailable)?;
        if res.status() == reqwest::StatusCode::PAYMENT_REQUIRED {
            return Err(STORAGE_FULL);
        }
        if !res.status().is_success() {
            let status = res.status();
            let code = res.json::<ErrorOut>().await.map(|e| e.error).unwrap_or_default();
            tracing::error!(%status, code, "account service refused a storage reservation");
            return Err(UNAVAILABLE);
        }
        res.json().await.map_err(unavailable)
    }

    /// Give `bytes` back after a write that shrank what this person stores.
    pub async fn release(&self, user: Uuid, bytes: i64) -> Result<Usage, ApiError> {
        debug_assert!(bytes > 0);
        let res = self
            .http
            .post(format!("{}/internal/usage/release", self.base))
            .bearer_auth(&self.secret)
            .json(&Delta { user_id: user, product: PRODUCT, delta_bytes: bytes })
            .send()
            .await
            .map_err(unavailable)?;
        if !res.status().is_success() {
            tracing::error!(status = %res.status(), "account service refused a storage release");
            return Err(UNAVAILABLE);
        }
        res.json().await.map_err(unavailable)
    }

    /// Tell the account service exactly how much Tasks holds for this person.
    pub async fn set_total(&self, user: Uuid, bytes: i64) -> Result<Usage, ApiError> {
        let res = self
            .http
            .put(format!("{}/internal/usage/{user}/{PRODUCT}", self.base))
            .bearer_auth(&self.secret)
            .json(&Total { bytes })
            .send()
            .await
            .map_err(unavailable)?;
        if !res.status().is_success() {
            tracing::error!(status = %res.status(), "account service refused a usage total");
            return Err(UNAVAILABLE);
        }
        res.json().await.map_err(unavailable)
    }
}

pub const STORAGE_FULL: ApiError = ApiError(StatusCode::PAYMENT_REQUIRED, "storage_full");

const UNAVAILABLE: ApiError = ApiError(StatusCode::SERVICE_UNAVAILABLE, "accounts_unavailable");

fn unavailable(e: reqwest::Error) -> ApiError {
    tracing::error!(error = %e, "could not reach the account service");
    UNAVAILABLE
}

pub(crate) fn cookie_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().strip_prefix(COOKIE)?.strip_prefix('='))
        .find(|t| !t.is_empty())
}

/// The signed-in person making this request, or 401.
pub async fn session_user(state: &AppState, headers: &HeaderMap) -> Result<Identity, ApiError> {
    let unauthorized = ApiError(StatusCode::UNAUTHORIZED, "unauthorized");
    let Some(token) = cookie_token(headers) else { return Err(unauthorized) };
    let who = state.accounts.identify(token).await?.ok_or(unauthorized)?;
    crate::observe::identify(who.id);
    Ok(who)
}

pub fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "database error");
    ApiError::SERVER
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn cookie_parsing() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("theme=dark; session=abc123; other=1"));
        assert_eq!(cookie_token(&h), Some("abc123"));
        h.insert(header::COOKIE, HeaderValue::from_static("sessionx=abc; other=1"));
        assert_eq!(cookie_token(&h), None);
        h.insert(header::COOKIE, HeaderValue::from_static("session="));
        assert_eq!(cookie_token(&h), None);
    }

    #[test]
    fn internal_secret() {
        let a = Accounts::new("http://x".into(), "s".repeat(32));
        let mut h = HeaderMap::new();
        assert!(!a.is_internal(&h));
        h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {}", "s".repeat(32))).unwrap());
        assert!(a.is_internal(&h));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer nope"));
        assert!(!a.is_internal(&h));
    }
}
