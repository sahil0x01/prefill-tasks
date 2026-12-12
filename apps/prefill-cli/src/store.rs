//! The account's records, decrypted here and held in memory while prefill is unlocked.

use std::collections::BTreeMap;

use anyhow::Result;
use serde_json::Value;

use crate::api::{Client, Refused};
use crate::crypto::{self, Key};

pub struct Store {
    pub client: Client,
    key: Key,
    cursor: i64,
    /// id → (version, decrypted value). Records that don't open are left out.
    pub recs: BTreeMap<String, (i64, Value)>,
}

fn is_conflict(e: &anyhow::Error) -> bool {
    e.downcast_ref::<Refused>().is_some_and(|r| r.status == 409 || r.code == "version_conflict")
}

impl Store {
    pub fn new(client: Client, key: Key) -> Self {
        Self { client, key, cursor: 0, recs: BTreeMap::new() }
    }

    /// Everything that changed since the last pull.
    pub async fn pull(&mut self) -> Result<()> {
        loop {
            let page = self.client.records(self.cursor).await?;
            for r in page.records {
                self.recs.remove(&r.id);
                if r.deleted {
                    continue;
                }
                if let Some(v) = crypto::open_record(&self.key, &r.id, &r.ciphertext) {
                    self.recs.insert(r.id, (r.version, v));
                }
            }
            self.cursor = page.next;
            if !page.more {
                return Ok(());
            }
        }
    }

    pub fn of_type<'a>(&'a self, kind: &'a str) -> impl Iterator<Item = (&'a String, &'a Value)> + 'a {
        self.recs.iter().filter(move |(_, (_, v))| v.get("type").and_then(Value::as_str) == Some(kind)).map(|(id, (_, v))| (id, v))
    }

    pub fn get(&self, id: &str) -> Option<&Value> {
        self.recs.get(id).map(|(_, v)| v)
    }

    pub async fn create(&mut self, value: Value) -> Result<String> {
        let id = uuid::Uuid::new_v4().to_string();
        let w = self.client.put(&id, 0, crypto::seal_record(&self.key, &id, &value)).await?;
        self.recs.insert(id.clone(), (w.version, value));
        Ok(id)
    }

    /// Change a record. When another device saved first, take its version and apply the change
    /// again on top, once, so fields changed elsewhere are kept.
    pub async fn update(&mut self, id: &str, change: impl Fn(&mut Value)) -> Result<Value> {
        for attempt in 0..2 {
            let Some((version, current)) = self.recs.get(id).cloned() else {
                anyhow::bail!("that task isn't there any more");
            };
            let mut next = current;
            change(&mut next);
            match self.client.put(id, version, crypto::seal_record(&self.key, id, &next)).await {
                Ok(w) => {
                    self.recs.insert(id.to_string(), (w.version, next.clone()));
                    return Ok(next);
                }
                Err(e) if attempt == 0 && is_conflict(&e) => self.pull().await?,
                Err(e) => return Err(e),
            }
        }
        unreachable!()
    }

    pub async fn remove(&mut self, id: &str) -> Result<()> {
        for attempt in 0..2 {
            let Some((version, _)) = self.recs.get(id).cloned() else { return Ok(()) };
            match self.client.delete(id, version).await {
                Ok(_) => {
                    self.recs.remove(id);
                    return Ok(());
                }
                Err(e) if attempt == 0 && is_conflict(&e) => self.pull().await?,
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }
}
