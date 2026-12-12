//! Who is calling, and their plan: asked of the shared prefill account service
//! (sahil0x01/prefill-accounts) through its `prefill-account` library, the same one Notes and
//! Journal use.
//!
//! Tasks keeps no accounts, passwords, sessions, plans or billing of its own. One prefill
//! account signs in to every prefill app, and one plan covers them all. The library reads the
//! shared `prefill_session` cookie and asks the account service whose it is, over the private
//! network, remembering the answer for a few seconds.
//!
//! Configuration (read by `Accounts::from_env`): `ACCOUNTS_URL`, `INTERNAL_TOKEN` (the same
//! secret as the account service) and `APP_ID` (`tasks`).

use axum::http::HeaderMap;
pub use prefill_account::{Accounts, Session as Identity, Usage};

use crate::{util::ApiError, AppState};

impl From<prefill_account::Error> for ApiError {
    fn from(e: prefill_account::Error) -> Self {
        ApiError(e.status(), e.code())
    }
}

/// The signed-in person making this request, or 401.
pub async fn session_user(state: &AppState, headers: &HeaderMap) -> Result<Identity, ApiError> {
    let who = state.accounts.session(headers).await?;
    crate::observe::identify(who.id);
    Ok(who)
}

pub fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "database error");
    ApiError::SERVER
}
