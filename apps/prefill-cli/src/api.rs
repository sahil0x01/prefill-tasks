//! Talking to prefill: the account service to sign in, Tasks' API for the encrypted records.
//! Both sit behind the same host, as they do for the browser.

use anyhow::{anyhow, bail, Result};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::crypto::Kdf;

#[derive(Debug, Deserialize)]
pub struct Me {
    pub keys: Keys,
}

#[derive(Debug, Deserialize)]
pub struct Keys {
    pub wrapped_account_key: String,
}

#[derive(Debug, Deserialize)]
pub struct Remote {
    pub id: String,
    pub version: i64,
    pub deleted: bool,
    pub ciphertext: String,
}

#[derive(Debug, Deserialize)]
pub struct Page {
    pub records: Vec<Remote>,
    pub next: i64,
    pub more: bool,
}

#[derive(Debug, Deserialize)]
pub struct Written {
    pub version: i64,
}

/// What a refused request said, so callers can tell a conflict or a full account apart.
#[derive(Debug)]
pub struct Refused {
    pub status: u16,
    pub code: String,
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let what = match self.code.as_str() {
            "invalid_credentials" => "wrong email or password",
            "storage_full" => "your prefill account is out of storage",
            "version_conflict" => "it changed somewhere else",
            "rate_limited" => "too many tries, wait a few minutes",
            "unauthorized" => "the session ended, run prefill unlock again",
            "accounts_unavailable" => "your prefill account didn't answer, try again in a moment",
            other => other,
        };
        write!(f, "{what} ({})", self.status)
    }
}
impl std::error::Error for Refused {}

pub struct Client {
    http: reqwest::Client,
    base: String,
    cookie: Option<String>,
}

impl Client {
    pub fn new(base: &str) -> Result<Self> {
        let base = base.trim_end_matches('/').to_string();
        if !base.starts_with("https://") && !base.starts_with("http://127.0.0.1") && !base.starts_with("http://localhost") {
            bail!("PREFILL_URL must be https (or a local address for development)");
        }
        let http = reqwest::Client::builder().user_agent(concat!("prefill-cli/", env!("CARGO_PKG_VERSION"))).build()?;
        Ok(Self { http, base, cookie: None })
    }

    async fn call<T: serde::de::DeserializeOwned>(&mut self, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<T> {
        let mut req = self.http.request(method, format!("{}{}", self.base, path));
        if let Some(c) = &self.cookie {
            req = req.header(reqwest::header::COOKIE, c);
        }
        if let Some(b) = body {
            req = req.json(&b);
        }
        let res = req.send().await.map_err(|e| anyhow!("couldn't reach prefill: {e}"))?;
        let status = res.status();
        // Keep the session the account service sets on sign-in (the browser's cookie, held in memory).
        for v in res.headers().get_all(reqwest::header::SET_COOKIE) {
            if let Some(pair) = v.to_str().ok().and_then(|s| s.split(';').next()) {
                if pair.starts_with("session=") || pair.starts_with("prefill_session=") {
                    self.cookie = Some(pair.to_string());
                }
            }
        }
        let data: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let code = data.get("error").and_then(Value::as_str).unwrap_or("server_error").to_string();
            return Err(Refused { status: status.as_u16(), code }.into());
        }
        Ok(serde_json::from_value(data)?)
    }

    pub async fn prelogin(&mut self, email: &str) -> Result<Kdf> {
        self.call(reqwest::Method::POST, "/api/auth/prelogin", Some(json!({ "email": email }))).await
    }

    pub async fn login(&mut self, email: &str, auth_key: &str) -> Result<Me> {
        let me: Me = self.call(reqwest::Method::POST, "/api/auth/login", Some(json!({ "email": email, "auth_key": auth_key }))).await?;
        if self.cookie.is_none() {
            bail!("signed in, but prefill sent no session");
        }
        Ok(me)
    }

    pub async fn logout(&mut self) {
        let _: Result<Value> = self.call(reqwest::Method::POST, "/api/auth/logout", Some(json!({}))).await;
    }

    pub async fn records(&mut self, since: i64) -> Result<Page> {
        self.call(reqwest::Method::GET, &format!("/api/records?since={since}&limit=200"), None).await
    }

    pub async fn put(&mut self, id: &str, base: i64, ciphertext: String) -> Result<Written> {
        self.call(reqwest::Method::PUT, &format!("/api/records/{id}"), Some(json!({ "base_version": base, "ciphertext": ciphertext }))).await
    }

    pub async fn delete(&mut self, id: &str, base: i64) -> Result<Value> {
        self.call(reqwest::Method::DELETE, &format!("/api/records/{id}?base_version={base}"), Some(json!({}))).await
    }
}
