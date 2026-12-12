//! The same keys and boxes as the browser's crypto worker (libsodium), so records sealed here open
//! there and the other way round.
//!
//!   password ──Argon2id(salt)──▶ master key ──KDF──▶ auth key (sent to sign in)
//!                                              └──▶ wrap key (opens the account key, stays here)

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use blake2::digest::{consts::U32, Mac};
use blake2::Blake2bMac;
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::Deserialize;
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;

#[derive(Debug, Clone, Deserialize)]
pub struct Kdf {
    pub salt: String,
    pub opslimit: u32,
    pub memlimit_kib: u32,
}

pub fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn unb64(text: &str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text.trim_end_matches('=')).map_err(|_| anyhow!("bad base64"))
}

/// libsodium's `crypto_kdf_derive_from_key`: keyed BLAKE2b, the subkey id as the salt and the
/// eight-character context as the personalisation, both zero-padded to 16 bytes.
pub fn kdf(master: &[u8; 32], id: u64, context: &str) -> Key {
    let mut salt = [0u8; 16];
    salt[..8].copy_from_slice(&id.to_le_bytes());
    let mut personal = [0u8; 16];
    personal[..context.len().min(8)].copy_from_slice(&context.as_bytes()[..context.len().min(8)]);
    let mut mac = Blake2bMac::<U32>::new_with_salt_and_personal(master, &salt, &personal).expect("32-byte key");
    mac.update(&[]);
    let mut out = Zeroizing::new([0u8; 32]);
    out.copy_from_slice(&mac.finalize().into_bytes());
    out
}

/// Argon2id v1.3, one lane: what `crypto_pwhash` with ARGON2ID13 does.
pub fn derive(password: &str, kdf_params: &Kdf) -> Result<(Key, Key)> {
    let salt = unb64(&kdf_params.salt)?;
    let params = argon2::Params::new(kdf_params.memlimit_kib, kdf_params.opslimit, 1, Some(32)).map_err(|e| anyhow!("{e}"))?;
    let argon = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut master = Zeroizing::new([0u8; 32]);
    // NFKC, as the browser does, so a password with accents derives the same key here.
    let password: String = unicode_normalization::UnicodeNormalization::nfkc(password).collect();
    argon.hash_password_into(password.as_bytes(), &salt, master.as_mut()).map_err(|e| anyhow!("{e}"))?;
    Ok((kdf(&master, 1, "pfauth01"), kdf(&master, 2, "pfwrap01")))
}

/// XChaCha20-Poly1305 with the purpose as additional data; the nonce goes first.
pub fn seal(key: &[u8; 32], purpose: &str, plain: &[u8]) -> Vec<u8> {
    let cipher = XChaCha20Poly1305::new(key.into());
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ct = cipher.encrypt(&nonce, Payload { msg: plain, aad: purpose.as_bytes() }).expect("encrypt");
    let mut out = nonce.to_vec();
    out.extend_from_slice(&ct);
    out
}

pub fn open(key: &[u8; 32], purpose: &str, blob: &[u8]) -> Option<Vec<u8>> {
    if blob.len() < 24 + 16 {
        return None;
    }
    let cipher = XChaCha20Poly1305::new(key.into());
    let nonce: [u8; 24] = blob[..24].try_into().ok()?;
    cipher.decrypt(&XNonce::from(nonce), Payload { msg: &blob[24..], aad: purpose.as_bytes() }).ok()
}

pub fn seal_record(key: &[u8; 32], id: &str, value: &serde_json::Value) -> String {
    b64(&seal(key, &format!("record:{id}"), value.to_string().as_bytes()))
}

pub fn open_record(key: &[u8; 32], id: &str, ciphertext: &str) -> Option<serde_json::Value> {
    let plain = open(key, &format!("record:{id}"), &unb64(ciphertext).ok()?)?;
    serde_json::from_slice(&plain).ok()
}

pub fn open_account_key(wrap: &[u8; 32], wrapped: &str) -> Result<Key> {
    let plain = open(wrap, "account-key", &unb64(wrapped)?).ok_or_else(|| anyhow!("wrong password"))?;
    let mut key = Zeroizing::new([0u8; 32]);
    if plain.len() != 32 {
        return Err(anyhow!("account key has the wrong size"));
    }
    key.copy_from_slice(&plain);
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Made with libsodium-wrappers-sumo, the library the browser uses.
    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn kdf_matches_libsodium() {
        let mut master = [0u8; 32];
        master.iter_mut().enumerate().for_each(|(i, b)| *b = i as u8);
        assert_eq!(hex(&*kdf(&master, 1, "pfauth01")), "4bba874e28956311ce364cba107d969f9835f0ccd00b779ea1358edcd7e60b60");
        assert_eq!(hex(&*kdf(&master, 2, "pfwrap01")), "4b761cb16efa21936dcdc855b6df976dab624e4a253c8c99988db62a3effa893");
    }

    #[test]
    fn argon2id_matches_libsodium() {
        let salt: Vec<u8> = (100..116).collect();
        let params = argon2::Params::new(8192, 2, 1, Some(32)).unwrap();
        let mut out = [0u8; 32];
        argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params).hash_password_into(b"correct horse", &salt, &mut out).unwrap();
        assert_eq!(hex(&out), "f28f53d24a03edef5c63f1013e64431dd6519a77ba38280305d29c926ee04066");
    }

    #[test]
    fn boxes_open_both_ways() {
        let key = [7u8; 32];
        let mut from_browser = vec![9u8; 24];
        from_browser.extend((0..23).map(|i| u8::from_str_radix(&"c55083a8469b04f283b76c2ac822d5ef5b6183f4e634a4"[i * 2..i * 2 + 2], 16).unwrap()));
        assert_eq!(open(&key, "record:abc", &from_browser).unwrap(), br#"{"a":1}"#);
        assert!(open(&key, "record:other", &from_browser).is_none(), "the purpose is bound in");
        let v = serde_json::json!({"type": "task", "title": "Hi"});
        assert_eq!(open_record(&key, "x", &seal_record(&key, "x", &v)).unwrap(), v);
        assert_eq!(b64(&[250, 251, 252, 1]), "-vv8AQ");
    }
}
