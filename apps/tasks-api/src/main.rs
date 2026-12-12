//! prefill Tasks API: encrypted records and files. Zero-knowledge: it stores ciphertext only.
//!
//! Accounts, sign-in, plans and billing belong to the shared prefill account service (one
//! account and one plan for every prefill app). This API asks it who is calling and
//! reserves storage there before every write that grows what a person stores.

mod accounts;
mod blobs;
mod observe;
mod records;
mod reminders;
mod s3;
mod usage;
mod util;
#[cfg(test)]
mod limit_tests;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::State,
    http::StatusCode,
    routing::{get, post, put},
    Router,
};
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions},
    PgPool,
};
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};
use util::RateLimiter;

/// The schema this service owns inside a shared Postgres. One schema per product.
const DEFAULT_SCHEMA: &str = "prefill_tasks";
const TEN_MINUTES: Duration = Duration::from_secs(10 * 60);

pub struct Limits {
    pub writes: RateLimiter,
}

impl Limits {
    pub fn new() -> Self {
        // Edits save as you type, so this is generous: 2 writes a second, sustained.
        Self { writes: RateLimiter::new(1200, TEN_MINUTES) }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub limits: Arc<Limits>,
    /// The shared prefill account service: who is calling, and storage on their plan.
    pub accounts: Arc<accounts::Accounts>,
    /// None until a VAPID key is configured; reminders are then kept but not sent.
    pub push: Option<Arc<reminders::Push>>,
    /// None until R2 (or another S3-compatible bucket) is configured.
    pub store: Option<Arc<s3::ObjectStore>>,
}

/// Schema names are interpolated into `CREATE SCHEMA`, so only allow plain identifiers.
fn valid_schema(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
        && !name.starts_with("pg_")
}

/// Create the schema if it is missing. Checks first, so a role that owns an
/// existing schema but cannot create schemas in the database still starts.
async fn ensure_schema(db: &PgPool, schema: &str) -> anyhow::Result<()> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)")
        .bind(schema)
        .fetch_one(db)
        .await?;
    if !exists {
        // Safe: `schema` passed `valid_schema` (lowercase letters, digits, `_`).
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(db)
            .await?;
        tracing::info!(schema, "created schema");
    }
    Ok(())
}

async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/records", get(records::list))
        .route(
            "/api/records/{id}",
            put(records::put)
                .delete(records::delete)
                .layer(axum::extract::DefaultBodyLimit::max(records::MAX_RECORD_BYTES * 4 / 3 + 4096)),
        )
        .route("/api/reminders", get(reminders::list))
        .route("/api/reminders/{id}", put(reminders::set))
        .route("/api/push/key", get(reminders::key))
        .route("/api/reminders/snooze", post(reminders::snooze))
        .route("/api/push/subscriptions", get(reminders::devices).post(reminders::subscribe).delete(reminders::unsubscribe))
        .route("/api/push/subscriptions/{id}", axum::routing::patch(reminders::pause_device).delete(reminders::remove_device))
        .route("/api/push/test", post(reminders::test_push))
        .route("/api/blobs", get(blobs::info).post(blobs::reserve))
        .route("/api/blobs/{id}", get(blobs::download).delete(blobs::remove))
        .route("/api/blobs/{id}/commit", post(blobs::commit))
        // For the account service only. Never routed from the internet (see deploy/shared-caddy.Caddyfile).
        .route("/internal/purge", post(usage::internal_purge))
        // One line per request: status and time, inside the request's own span (id, route).
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(tower_http::trace::DefaultMakeSpan::new().level(tracing::Level::DEBUG))
                .on_response(tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO))
                // handlers log the cause themselves; this line is only context for it
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .layer(axum::middleware::from_fn(observe::request))
        .with_state(state)
}

fn main() -> anyhow::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("vapid-keys") {
        reminders::print_new_keys();
        return Ok(());
    }
    dotenvy::dotenv().ok();
    // The reporter starts before the runtime so it also sees panics in worker threads.
    let reporter = observe::init();
    let json_logs = std::env::var("LOG_FORMAT").is_ok_and(|v| v == "json");
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("tasks_api=info,tower_http=info"));
    let lines = if json_logs { tracing_subscriber::fmt::layer().json().boxed() } else { tracing_subscriber::fmt::layer().boxed() };
    // Errors become reports; warnings and info become the breadcrumbs shown with them.
    tracing_subscriber::registry().with(filter).with(lines).with(reporter.is_some().then(|| sentry::integrations::tracing::ErrorLayer::new().with_filter(tracing_subscriber::filter::LevelFilter::ERROR)))
        .with(reporter.is_some().then(sentry::integrations::tracing::BreadcrumbLayer::new)).init();
    if reporter.is_some() {
        tracing::info!("error reporting is on");
    }
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(run())
}

/// Connect to Postgres with every name resolved in `schema`, create it if missing and migrate.
pub async fn connect(database_url: &str, schema: &str) -> anyhow::Result<PgPool> {
    anyhow::ensure!(valid_schema(schema), "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}");
    // Every connection resolves unqualified names in this schema only, so the
    // tables and sqlx's own `_sqlx_migrations` never land in `public` or in
    // another product's schema.
    let options = database_url.parse::<PgConnectOptions>()?.options([("search_path", schema)]);
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    Ok(db)
}

async fn run() -> anyhow::Result<()> {
    let database_url = std::env::var("DATABASE_URL")
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| anyhow::anyhow!("DATABASE_URL is not set; point it at the shared Postgres"))?;
    let bind: SocketAddr = std::env::var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8083".into())
        .parse()?;
    // ACCOUNTS_URL, INTERNAL_TOKEN and APP_ID (defaults to `tasks`), read by the account library.
    if std::env::var("APP_ID").map_or(true, |v| v.is_empty()) {
        std::env::set_var("APP_ID", "tasks");
    }
    let schema = std::env::var("DATABASE_SCHEMA").unwrap_or_else(|_| DEFAULT_SCHEMA.into());
    let db = connect(&database_url, &schema).await?;
    tracing::info!(schema, "migrations applied");

    let state = AppState {
        db,
        limits: Arc::new(Limits::new()),
        accounts: Arc::new(accounts::Accounts::from_env().map_err(|e| anyhow::anyhow!(e))?),
        push: reminders::Push::from_env()?.map(Arc::new),
        store: s3::ObjectStore::from_env()?.map(Arc::new),
    };
    reminders::spawn_sender(state.clone());
    if let Some(store) = state.store.clone() {
        let state = state.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(10 * 60));
            loop {
                tick.tick().await;
                match blobs::reap_pending(&state, &store).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!(removed = n, "removed unfinished uploads"),
                    Err(e) => tracing::error!(error = %e, "unfinished upload cleanup failed"),
                }
            }
        });
    }
    usage::spawn_reconciler(state.clone());
    let listener = tokio::net::TcpListener::bind(bind).await?;
    tracing::info!(%bind, "tasks-api listening");
    axum::serve(listener, router(state).into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_names() {
        for ok in ["prefill_tasks", "tasks", "_x1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Tasks", "1tasks", "pg_temp", "a-b", "a\"; DROP", "public.x"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }
}
