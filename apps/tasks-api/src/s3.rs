//! A very small S3-compatible client (Cloudflare R2, MinIO): signed URLs and the three
//! calls the server makes itself. Signatures are AWS Signature Version 4 in the query string.

use std::time::Duration;

use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

pub struct ObjectStore {
    /// `https://<account>.r2.cloudflarestorage.com`, no trailing slash.
    endpoint: String,
    host: String,
    bucket: String,
    access_key: String,
    secret_key: String,
    http: reqwest::Client,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("hmac takes any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// RFC 3986 percent-encoding, as SigV4 wants it. `/` is kept when encoding a path.
fn encode(s: &str, keep_slash: bool) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b'/' if keep_slash => out.push('/'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The query string of a presigned URL, signature last.
#[allow(clippy::too_many_arguments)]
fn presign_query(
    method: &str,
    host: &str,
    path: &str,
    content_length: Option<u64>,
    access_key: &str,
    secret_key: &str,
    region: &str,
    now: DateTime<Utc>,
    expires: u64,
) -> String {
    let date = now.format("%Y%m%d").to_string();
    let stamp = now.format("%Y%m%dT%H%M%SZ").to_string();
    let scope = format!("{date}/{region}/s3/aws4_request");
    let (headers, signed) = match content_length {
        Some(n) => (format!("content-length:{n}\nhost:{host}\n"), "content-length;host"),
        None => (format!("host:{host}\n"), "host"),
    };
    // Already in alphabetical order, as the canonical form requires.
    let query = format!(
        "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential={}&X-Amz-Date={stamp}&X-Amz-Expires={expires}&X-Amz-SignedHeaders={}",
        encode(&format!("{access_key}/{scope}"), false),
        encode(signed, false),
    );
    let canonical = format!("{method}\n{}\n{query}\n{headers}\n{signed}\nUNSIGNED-PAYLOAD", encode(path, true));
    let to_sign = format!("AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let k = hmac(format!("AWS4{secret_key}").as_bytes(), date.as_bytes());
    let k = hmac(&k, region.as_bytes());
    let k = hmac(&k, b"s3");
    let k = hmac(&k, b"aws4_request");
    format!("{query}&X-Amz-Signature={}", hex(&hmac(&k, to_sign.as_bytes())))
}

impl ObjectStore {
    pub fn from_env() -> anyhow::Result<Option<Self>> {
        let get = |k: &str| std::env::var(k).unwrap_or_default();
        let (bucket, access_key, secret_key) = (get("R2_BUCKET"), get("R2_ACCESS_KEY_ID"), get("R2_SECRET_ACCESS_KEY"));
        let endpoint = match (get("R2_ENDPOINT"), get("R2_ACCOUNT_ID")) {
            (e, _) if !e.is_empty() => e,
            (_, a) if !a.is_empty() => format!("https://{a}.r2.cloudflarestorage.com"),
            _ => String::new(),
        };
        if bucket.is_empty() && access_key.is_empty() && secret_key.is_empty() && endpoint.is_empty() {
            tracing::info!("object storage is off (no R2_* settings): files are kept inside records");
            return Ok(None);
        }
        anyhow::ensure!(
            !bucket.is_empty() && !access_key.is_empty() && !secret_key.is_empty() && !endpoint.is_empty(),
            "object storage needs R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_ACCOUNT_ID (or R2_ENDPOINT)"
        );
        let endpoint = endpoint.trim_end_matches('/').to_owned();
        let host = endpoint.split("://").nth(1).unwrap_or(&endpoint).to_owned();
        Ok(Some(Self {
            endpoint,
            host,
            bucket,
            access_key,
            secret_key,
            http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build()?,
        }))
    }

    fn url(&self, method: &str, key: &str, content_length: Option<u64>, expires: u64) -> String {
        let path = format!("/{}/{key}", self.bucket);
        let q = presign_query(method, &self.host, &path, content_length, &self.access_key, &self.secret_key, "auto", Utc::now(), expires);
        format!("{}{}?{q}", self.endpoint, encode(&path, true))
    }

    /// A URL the browser can PUT exactly `size` bytes to, for the next fifteen minutes.
    pub fn upload_url(&self, key: &str, size: u64) -> String {
        self.url("PUT", key, Some(size), 15 * 60)
    }

    /// A URL the browser can GET from for the next ten minutes.
    pub fn download_url(&self, key: &str) -> String {
        self.url("GET", key, None, 10 * 60)
    }

    /// The object's size, or None when it isn't there.
    pub async fn size(&self, key: &str) -> anyhow::Result<Option<u64>> {
        let res = self.http.head(self.url("HEAD", key, None, 60)).send().await?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        anyhow::ensure!(res.status().is_success(), "storage answered {}", res.status());
        Ok(res.headers().get(reqwest::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()))
    }

    /// Delete an object. Already gone counts as deleted.
    pub async fn delete(&self, key: &str) -> anyhow::Result<()> {
        let res = self.http.delete(self.url("DELETE", key, None, 60)).send().await?;
        anyhow::ensure!(res.status().is_success() || res.status() == reqwest::StatusCode::NOT_FOUND, "storage answered {}", res.status());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The worked example from AWS's Signature Version 4 query-string documentation.
    #[test]
    fn matches_the_aws_example() {
        let now = DateTime::parse_from_rfc3339("2013-05-24T00:00:00Z").unwrap().with_timezone(&Utc);
        let q = presign_query("GET", "examplebucket.s3.amazonaws.com", "/test.txt", None, "AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "us-east-1", now, 86400);
        assert!(q.ends_with("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"), "{q}");
    }

    #[test]
    fn upload_urls_sign_the_length() {
        let now = Utc::now();
        let a = presign_query("PUT", "h", "/b/k", Some(10), "a", "s", "auto", now, 60);
        let b = presign_query("PUT", "h", "/b/k", Some(11), "a", "s", "auto", now, 60);
        assert_ne!(a, b);
        assert!(a.contains("content-length%3Bhost") || a.contains("content-length;host"));
    }
}
