//! Storage limits end to end: tasks-api against a real Postgres and a stand-in for the
//! account service that keeps the account-wide count the way the real one must.
//!
//! Needs a Postgres: set TEST_DATABASE_URL (each test uses its own schema), e.g.
//! `TEST_DATABASE_URL=postgres://prefill@localhost:5436/prefill cargo test -p tasks-api`.
//! Without it these tests are skipped.

use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{accounts::Accounts, usage, AppState, Limits};

const SECRET: &str = "test-internal-secret-0123456789abcdef";
const TOKEN: &str = "test-session-token";

/// The account service's ledger for one person: what each product uses and the plan's limit.
#[derive(Default)]
struct Ledger {
    limit: i64,
    /// Bytes the person stores in other prefill apps (Notes, Journal).
    elsewhere: i64,
    tasks: i64,
    /// When set, every usage call fails, as if the account service were down.
    down: bool,
    calls: Vec<String>,
}

type Shared = Arc<Mutex<Ledger>>;

fn authorized(h: &HeaderMap) -> bool {
    h.get("authorization").and_then(|v| v.to_str().ok()) == Some(&format!("Bearer {SECRET}"))
}

fn usage_out(l: &Ledger) -> Value {
    json!({ "used_bytes": l.elsewhere + l.tasks, "limit_bytes": l.limit })
}

async fn session(State(s): State<(Shared, Uuid)>, h: HeaderMap) -> (StatusCode, Json<Value>) {
    if !authorized(&h) || h.get("x-session-token").and_then(|v| v.to_str().ok()) != Some(TOKEN) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "unauthorized" })));
    }
    let limit = s.0.lock().unwrap().limit;
    (StatusCode::OK, Json(json!({ "user": { "id": s.1, "email_verified": true }, "plan": { "id": "free", "storage_limit_bytes": limit } })))
}

async fn reserve(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    let mut l = s.0.lock().unwrap();
    let n = b["delta_bytes"].as_i64().unwrap();
    assert!(n > 0, "reserve is only for growth");
    assert_eq!(b["product"], "tasks");
    l.calls.push(format!("reserve {n}"));
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "down" })));
    }
    if l.elsewhere + l.tasks + n > l.limit {
        return (StatusCode::PAYMENT_REQUIRED, Json(json!({ "error": "storage_full" })));
    }
    l.tasks += n;
    (StatusCode::OK, Json(usage_out(&l)))
}

async fn release(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    let mut l = s.0.lock().unwrap();
    let n = b["delta_bytes"].as_i64().unwrap();
    assert!(n > 0, "release is only for shrinking");
    l.calls.push(format!("release {n}"));
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "down" })));
    }
    l.tasks = (l.tasks - n).max(0);
    (StatusCode::OK, Json(usage_out(&l)))
}

async fn total(State(s): State<(Shared, Uuid)>, h: HeaderMap, Path((_user, product)): Path<(Uuid, String)>, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    assert_eq!(product, "tasks");
    let mut l = s.0.lock().unwrap();
    let n = b["bytes"].as_i64().unwrap();
    l.calls.push(format!("total {n}"));
    l.tasks = n;
    (StatusCode::OK, Json(usage_out(&l)))
}

async fn serve(app: Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    addr
}

struct Harness {
    api: String,
    http: reqwest::Client,
    ledger: Shared,
    state: AppState,
    user: Uuid,
}

impl Harness {
    async fn new(limit: i64, elsewhere: i64) -> Option<Self> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return None;
        };
        let schema = format!("t_{}", Uuid::new_v4().simple());
        let db = crate::connect(&url, &schema).await.unwrap();
        let user = Uuid::new_v4();
        let ledger: Shared = Arc::new(Mutex::new(Ledger { limit, elsewhere, ..Default::default() }));
        let accounts_app = Router::new()
            .route("/internal/session", get(session))
            .route("/internal/usage/reserve", post(reserve))
            .route("/internal/usage/release", post(release))
            .route("/internal/usage/{user}/{product}", put(total))
            .with_state((ledger.clone(), user));
        let accounts_addr = serve(accounts_app).await;
        let state = AppState {
            db,
            limits: Arc::new(Limits::new()),
            accounts: Arc::new(Accounts::new(format!("http://{accounts_addr}"), SECRET.into())),
            drift: Arc::new(usage::Drift::default()),
            push: None,
            store: None,
        };
        let api = format!("http://{}", serve(crate::router(state.clone())).await);
        Some(Self { api, http: reqwest::Client::new(), ledger, state, user })
    }

    async fn put(&self, id: Uuid, base: i64, bytes: usize) -> (StatusCode, Value) {
        let ct = crate::util::b64_encode(&vec![7u8; bytes]);
        let res = self
            .http
            .put(format!("{}/api/records/{id}", self.api))
            .header("cookie", format!("session={TOKEN}"))
            .json(&json!({ "base_version": base, "ciphertext": ct }))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    async fn delete(&self, id: Uuid, base: i64) -> (StatusCode, Value) {
        let res = self
            .http
            .delete(format!("{}/api/records/{id}?base_version={base}", self.api))
            .header("cookie", format!("session={TOKEN}"))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    fn tasks_in_ledger(&self) -> i64 {
        self.ledger.lock().unwrap().tasks
    }

    async fn stored(&self) -> i64 {
        usage::stored_bytes(&self.state.db, self.user).await.unwrap()
    }
}

#[tokio::test]
async fn writes_within_the_plan_are_counted() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    let (s, body) = h.put(id, 0, 1000).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["storage_used_bytes"], 1000);
    // Growing the same record reserves only the difference.
    let (s, _) = h.put(id, 1, 1500).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 1500);
    assert_eq!(h.stored().await, 1500);
}

#[tokio::test]
async fn a_write_past_the_limit_is_refused_and_nothing_is_stored() {
    let Some(h) = Harness::new(2000, 0).await else { return };
    let (s, _) = h.put(Uuid::new_v4(), 0, 1500).await;
    assert_eq!(s, StatusCode::OK);
    let refused = Uuid::new_v4();
    let (s, body) = h.put(refused, 0, 600).await;
    assert_eq!(s, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(body["error"], "storage_full");
    assert_eq!(h.tasks_in_ledger(), 1500);
    assert_eq!(h.stored().await, 1500, "the refused record must not be written");
    // Exactly at the limit is allowed.
    let (s, _) = h.put(Uuid::new_v4(), 0, 500).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 2000);
}

#[tokio::test]
async fn the_limit_counts_storage_in_other_prefill_apps() {
    // One plan for every app: 9,000 of 10,000 bytes are already used by Notes and Journal.
    let Some(h) = Harness::new(10_000, 9_000).await else { return };
    let (s, body) = h.put(Uuid::new_v4(), 0, 1200).await;
    assert_eq!(s, StatusCode::PAYMENT_REQUIRED, "{body}");
    let (s, body) = h.put(Uuid::new_v4(), 0, 1000).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["storage_used_bytes"], 10_000);
}

#[tokio::test]
async fn a_full_account_can_still_shrink_and_delete() {
    let Some(h) = Harness::new(2000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 2000).await.0, StatusCode::OK);
    // Shrinking never asks for room, and gives the freed bytes back.
    let (s, body) = h.put(id, 1, 500).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(h.tasks_in_ledger(), 500);
    let (s, _) = h.delete(id, 2).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 0);
    assert_eq!(h.stored().await, 0);
}

#[tokio::test]
async fn a_conflicting_write_reserves_nothing() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let (s, _) = h.put(id, 0, 5000).await; // stale base version
    assert_eq!(s, StatusCode::CONFLICT);
    assert_eq!(h.tasks_in_ledger(), 100);
    assert!(!h.ledger.lock().unwrap().calls.iter().any(|c| c == "reserve 4900"));
}

#[tokio::test]
async fn when_the_account_service_is_down_growth_is_refused() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    h.ledger.lock().unwrap().down = true;
    let (s, body) = h.put(Uuid::new_v4(), 0, 100).await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(h.stored().await, 0, "never write without a reservation");
}

#[tokio::test]
async fn a_lost_release_is_fixed_by_reconciliation() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 3000).await.0, StatusCode::OK);
    h.ledger.lock().unwrap().down = true;
    // The delete still succeeds; the release fails and the person is marked for resending.
    let (s, _) = h.delete(id, 1).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 3000, "still counted while the account service is down");
    h.ledger.lock().unwrap().down = false;
    let sent = usage::reconcile(&h.state, std::time::Duration::from_secs(3600)).await.unwrap();
    assert!(sent >= 1);
    assert_eq!(h.tasks_in_ledger(), 0);
}

#[tokio::test]
async fn concurrent_writes_cannot_overshoot_the_limit() {
    let Some(h) = Harness::new(5000, 0).await else { return };
    let h = Arc::new(h);
    let mut jobs = Vec::new();
    for _ in 0..10 {
        let h = h.clone();
        jobs.push(tokio::spawn(async move { h.put(Uuid::new_v4(), 0, 1000).await.0 }));
    }
    let mut ok = 0;
    for j in jobs {
        if j.await.unwrap() == StatusCode::OK {
            ok += 1;
        }
    }
    assert_eq!(ok, 5);
    assert_eq!(h.tasks_in_ledger(), 5000);
    assert_eq!(h.stored().await, 5000);
}

#[tokio::test]
async fn internal_calls_need_the_secret() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    assert_eq!(h.put(Uuid::new_v4(), 0, 700).await.0, StatusCode::OK);
    let url = format!("{}/internal/usage/{}", h.api, h.user);
    assert_eq!(h.http.get(&url).send().await.unwrap().status(), StatusCode::UNAUTHORIZED);
    let res = h.http.get(&url).bearer_auth(SECRET).send().await.unwrap();
    assert_eq!(res.json::<Value>().await.unwrap()["bytes"], 700);
    let purge = format!("{}/internal/users/{}/purge", h.api, h.user);
    assert_eq!(h.http.post(&purge).send().await.unwrap().status(), StatusCode::UNAUTHORIZED);
    assert_eq!(h.http.post(&purge).bearer_auth(SECRET).send().await.unwrap().status(), StatusCode::OK);
    assert_eq!(h.stored().await, 0);
}

#[tokio::test]
async fn no_session_no_write() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let res = h
        .http
        .put(format!("{}/api/records/{}", h.api, Uuid::new_v4()))
        .header("cookie", "session=someone-else")
        .json(&json!({ "base_version": 0, "ciphertext": crate::util::b64_encode(&[1u8; 64]) }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

// ── reminders: they ride along with records but never count as storage

async fn remind(h: &Harness, id: Uuid, at: Option<i64>) -> StatusCode {
    h.http
        .put(format!("{}/api/reminders/{id}", h.api))
        .header("cookie", format!("session={TOKEN}"))
        .json(&json!({ "fire_at": at }))
        .send()
        .await
        .unwrap()
        .status()
}

async fn pending(h: &Harness) -> Vec<Value> {
    h.http
        .get(format!("{}/api/reminders", h.api))
        .header("cookie", format!("session={TOKEN}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap()
}

#[tokio::test]
async fn reminders_only_for_your_own_records_and_gone_with_them() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let at = chrono::Utc::now().timestamp_millis() + 3_600_000;
    assert_eq!(remind(&h, Uuid::new_v4(), Some(at)).await, StatusCode::NOT_FOUND);
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    assert_eq!(remind(&h, id, Some(at)).await, StatusCode::OK);
    assert_eq!(pending(&h).await.len(), 1);
    assert_eq!(h.tasks_in_ledger(), 100, "a reminder is not storage");
    assert_eq!(h.delete(id, 1).await.0, StatusCode::OK);
    assert!(pending(&h).await.is_empty(), "deleting a task takes its reminder");
}

#[tokio::test]
async fn due_reminders_are_sent_once() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let past = chrono::Utc::now().timestamp_millis() - 1000;
    assert_eq!(remind(&h, id, Some(past)).await, StatusCode::OK);
    crate::reminders::send_due(&h.state).await.unwrap();
    assert!(pending(&h).await.is_empty());
    // Setting the same time again doesn't send it twice; a new time does.
    assert_eq!(remind(&h, id, Some(past)).await, StatusCode::OK);
    assert!(pending(&h).await.is_empty());
    assert_eq!(remind(&h, id, Some(past + 60_000)).await, StatusCode::OK);
    assert_eq!(pending(&h).await.len(), 1);
    assert_eq!(remind(&h, id, None).await, StatusCode::OK);
    assert!(pending(&h).await.is_empty());
}

#[tokio::test]
async fn push_subscriptions_only_for_browser_push_services() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let sub = |endpoint: &'static str| {
        h.http
            .post(format!("{}/api/push/subscriptions", h.api))
            .header("cookie", format!("session={TOKEN}"))
            .json(&json!({ "endpoint": endpoint }))
            .send()
    };
    assert_eq!(sub("https://fcm.googleapis.com/fcm/send/abc").await.unwrap().status(), StatusCode::OK);
    assert_eq!(sub("https://internal.example/hook").await.unwrap().status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn devices_can_be_listed_paused_and_removed() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let ep = "https://fcm.googleapis.com/fcm/send/devtest";
    let r = h.http.post(format!("{}/api/push/subscriptions", h.api)).header("cookie", format!("session={TOKEN}")).json(&json!({ "endpoint": ep, "label": "Firefox on macOS\n" })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let list: Vec<Value> = h.http.get(format!("{}/api/push/subscriptions", h.api)).header("cookie", format!("session={TOKEN}")).send().await.unwrap().json().await.unwrap();
    let dev = list.iter().find(|d| d["endpoint"] == ep).unwrap();
    assert_eq!(dev["label"], "Firefox on macOS");
    let id = dev["id"].as_str().unwrap();
    let r = h.http.patch(format!("{}/api/push/subscriptions/{id}", h.api)).header("cookie", format!("session={TOKEN}")).json(&json!({ "paused": true })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let paused: bool = sqlx::query_scalar("SELECT paused FROM push_subscriptions WHERE endpoint = $1").bind(ep).fetch_one(&h.state.db).await.unwrap();
    assert!(paused);
    let r = h.http.delete(format!("{}/api/push/subscriptions/{id}", h.api)).header("cookie", format!("session={TOKEN}")).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM push_subscriptions WHERE endpoint = $1").bind(ep).fetch_one(&h.state.db).await.unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn snooze_brings_back_what_was_just_sent() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    assert_eq!(remind(&h, id, Some(chrono::Utc::now().timestamp_millis() - 1000)).await, StatusCode::OK);
    crate::reminders::send_due(&h.state).await.unwrap();
    assert!(pending(&h).await.is_empty());
    let later = chrono::Utc::now().timestamp_millis() + 3_600_000;
    let r = h.http.post(format!("{}/api/reminders/snooze", h.api)).header("cookie", format!("session={TOKEN}")).json(&json!({ "until": later })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let p = pending(&h).await;
    assert_eq!(p.len(), 1);
    assert_eq!(p[0]["fire_at"], later);
}
