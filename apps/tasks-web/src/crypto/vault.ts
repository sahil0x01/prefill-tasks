/**
 * Key handling for a prefill account. Runs inside a Web Worker (see
 * crypto.worker.ts) so Argon2 never blocks typing and the unlocked account key
 * never exists on the main thread.
 *
 *   password ──Argon2id(salt)──▶ master key ──KDF──▶ auth key   (sent to the server)
 *                                               └──▶ wrap key   (never leaves the browser)
 *
 *   account key (random)  = encrypts everything of the user's
 *     wrapped by the wrap key      → lets the password unlock it
 *     wrapped by the recovery key  → lets the recovery key unlock it
 *   keypair: public key is stored in the clear, private key wrapped by the account key
 */
import sodium from "libsodium-wrappers-sumo";

export type Kdf = { salt: string; opslimit: number; memlimit_kib: number };

export type KeyBundle = {
  wrapped_account_key: string;
  recovery_wrapped_account_key: string;
  public_key: string;
  wrapped_private_key: string;
  /** Proof (not the key itself) that we hold the recovery key. */
  recovery_auth_key: string;
};

/** What the server needs to swap in new password keys and a new recovery key. */
export type PasswordChange = { currentAuthKey: string; authKey: string; kdf: Kdf; wrapped_account_key: string };
export type RecoveryKeyChange = {
  currentAuthKey: string;
  recovery_wrapped_account_key: string;
  recovery_auth_key: string;
  recoveryKey: string;
};
export type Recovered = {
  authKey: string;
  kdf: Kdf;
  wrapped_account_key: string;
  recovery_wrapped_account_key: string;
  new_recovery_auth_key: string;
  /** The replacement recovery key, to show once. */
  recoveryKey: string;
};

export type NewAccount = { authKey: string; kdf: Kdf; keys: KeyBundle; recoveryKey: string };

/** Interactive-plus Argon2id: ~64 MiB, 3 passes. Stored per account so it can be raised later. */
const DEFAULT_OPS = 3;
const DEFAULT_MEM_KIB = 65_536;

const AUTH_CONTEXT = "pfauth01";
const WRAP_CONTEXT = "pfwrap01";
const RECOVERY_AUTH_CONTEXT = "pfrecov1";

/** Files are sealed in pieces this big; each piece adds a 24-byte nonce and a 16-byte tag. */
export const BLOB_CHUNK = 4 * 1024 * 1024;
const BLOB_OVERHEAD = 40;

const b64 = () => sodium.base64_variants.URLSAFE_NO_PADDING;
const enc = (bytes: Uint8Array) => sodium.to_base64(bytes, b64());
const dec = (text: string) => sodium.from_base64(text, b64());

/** Authenticated encryption with the purpose bound in, so a blob can't be swapped for another kind. */
function seal(key: Uint8Array, purpose: string, plaintext: Uint8Array): Uint8Array {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, purpose, null, nonce, key);
  const out = new Uint8Array(nonce.length + ct.length);
  out.set(nonce);
  out.set(ct, nonce.length);
  return out;
}

function open(key: Uint8Array, purpose: string, blob: Uint8Array): Uint8Array | null {
  const n = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (blob.length < n + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES) return null;
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(n), purpose, blob.subarray(0, n), key);
  } catch {
    return null;
  }
}

function derive(password: string, kdf: Kdf): { authKey: Uint8Array; wrapKey: Uint8Array } {
  // NFKC so the same password typed on another device or keyboard derives the same key.
  const master = sodium.crypto_pwhash(
    32,
    password.normalize("NFKC"),
    dec(kdf.salt),
    kdf.opslimit,
    kdf.memlimit_kib * 1024,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const authKey = sodium.crypto_kdf_derive_from_key(32, 1, AUTH_CONTEXT, master);
  const wrapKey = sodium.crypto_kdf_derive_from_key(32, 2, WRAP_CONTEXT, master);
  sodium.memzero(master);
  return { authKey, wrapKey };
}

/** What we send to prove we hold the recovery key: a subkey, so the key itself never leaves. */
function recoveryProof(recoveryKey: Uint8Array): string {
  return enc(sodium.crypto_kdf_derive_from_key(32, 3, RECOVERY_AUTH_CONTEXT, recoveryKey));
}

/** New password keys: a fresh salt and the keys derived from it. */
function newPasswordKeys(password: string): { kdf: Kdf; authKey: Uint8Array; wrapKey: Uint8Array } {
  const kdf: Kdf = {
    salt: enc(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)),
    opslimit: DEFAULT_OPS,
    memlimit_kib: DEFAULT_MEM_KIB,
  };
  return { kdf, ...derive(password, kdf) };
}

// Crockford base32: no I, L, O, U, so a recovery key survives being read aloud or copied by hand.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function encodeRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

export function decodeRecoveryKey(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 52) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return out.length === 32 ? new Uint8Array(out) : null;
}

export class Vault {
  #accountKey: Uint8Array | null = null;
  #wrapKey: Uint8Array | null = null;
  #recoveryKey: Uint8Array | null = null;

  async ready() {
    await sodium.ready;
  }

  /** Make every key for a new account. The account key stays here, so signing up leaves you unlocked. */
  async createAccount(password: string): Promise<NewAccount> {
    await sodium.ready;
    const kdf: Kdf = {
      salt: enc(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)),
      opslimit: DEFAULT_OPS,
      memlimit_kib: DEFAULT_MEM_KIB,
    };
    const { authKey, wrapKey } = derive(password, kdf);
    const accountKey = sodium.randombytes_buf(32);
    const recoveryKey = sodium.randombytes_buf(32);
    const pair = sodium.crypto_box_keypair();

    const keys: KeyBundle = {
      wrapped_account_key: enc(seal(wrapKey, "account-key", accountKey)),
      recovery_wrapped_account_key: enc(seal(recoveryKey, "account-key", accountKey)),
      public_key: enc(pair.publicKey),
      wrapped_private_key: enc(seal(accountKey, "private-key", pair.privateKey)),
      recovery_auth_key: recoveryProof(recoveryKey),
    };
    const shown = encodeRecoveryKey(recoveryKey);
    sodium.memzero(wrapKey);
    sodium.memzero(recoveryKey);
    sodium.memzero(pair.privateKey);
    this.#accountKey = accountKey;
    return { authKey: enc(authKey), kdf, keys, recoveryKey: shown };
  }

  /** First half of signing in: derive keys from the password, return the auth key to send. */
  async deriveLogin(password: string, kdf: Kdf): Promise<string> {
    await sodium.ready;
    const { authKey, wrapKey } = derive(password, kdf);
    if (this.#wrapKey) sodium.memzero(this.#wrapKey);
    this.#wrapKey = wrapKey;
    return enc(authKey);
  }

  /** Second half: open the account key with the password-derived key. False means a wrong password. */
  async unlock(wrappedAccountKey: string): Promise<boolean> {
    if (!this.#wrapKey) return false;
    const key = open(this.#wrapKey, "account-key", dec(wrappedAccountKey));
    sodium.memzero(this.#wrapKey);
    this.#wrapKey = null;
    if (!key) return false;
    this.#accountKey = key;
    return true;
  }

  /** Open the account key with the current password, or null if the password is wrong. */
  #openWithPassword(password: string, kdf: Kdf, wrappedAccountKey: string) {
    const { authKey, wrapKey } = derive(password, kdf);
    const accountKey = open(wrapKey, "account-key", dec(wrappedAccountKey));
    sodium.memzero(wrapKey);
    return { authKey, accountKey };
  }

  /**
   * Change the password. Checks the current one by opening the account key with it, then
   * wraps the same account key under keys from the new one. Nothing is re-encrypted.
   */
  async changePassword(current: string, kdf: Kdf, wrappedAccountKey: string, next: string): Promise<PasswordChange | null> {
    await sodium.ready;
    const { authKey: currentAuth, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    const fresh = newPasswordKeys(next);
    const out: PasswordChange = {
      currentAuthKey: enc(currentAuth),
      authKey: enc(fresh.authKey),
      kdf: fresh.kdf,
      wrapped_account_key: enc(seal(fresh.wrapKey, "account-key", accountKey)),
    };
    sodium.memzero(fresh.wrapKey);
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    this.#accountKey = accountKey;
    return out;
  }

  /** Prove the password is right: the auth key the server expects, or null when it is wrong. */
  async authKeyFor(current: string, kdf: Kdf, wrappedAccountKey: string): Promise<string | null> {
    await sodium.ready;
    const { authKey, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    sodium.memzero(accountKey);
    return enc(authKey);
  }

  /** Make a new recovery key (for a lost one). The old one stops working once the server has the new one. */
  async newRecoveryKey(current: string, kdf: Kdf, wrappedAccountKey: string): Promise<RecoveryKeyChange | null> {
    await sodium.ready;
    const { authKey: currentAuth, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    const recoveryKey = sodium.randombytes_buf(32);
    const out: RecoveryKeyChange = {
      currentAuthKey: enc(currentAuth),
      recovery_wrapped_account_key: enc(seal(recoveryKey, "account-key", accountKey)),
      recovery_auth_key: recoveryProof(recoveryKey),
      recoveryKey: encodeRecoveryKey(recoveryKey),
    };
    sodium.memzero(recoveryKey);
    sodium.memzero(accountKey);
    return out;
  }

  /** Recovery, step 1: turn what the user typed into the proof to send. Null if it isn't a recovery key. */
  async beginRecovery(recoveryKeyText: string): Promise<string | null> {
    await sodium.ready;
    const key = decodeRecoveryKey(recoveryKeyText);
    if (!key) return null;
    if (this.#recoveryKey) sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = key;
    return recoveryProof(key);
  }

  /**
   * Recovery, step 2: open the account key with the recovery key, then wrap it under the new
   * password and under a brand-new recovery key. Leaves the vault unlocked. Null if it won't open.
   */
  async finishRecovery(recoveryWrappedAccountKey: string, newPassword: string): Promise<Recovered | null> {
    await sodium.ready;
    if (!this.#recoveryKey) return null;
    const accountKey = open(this.#recoveryKey, "account-key", dec(recoveryWrappedAccountKey));
    sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = null;
    if (!accountKey) return null;

    const fresh = newPasswordKeys(newPassword);
    const nextRecovery = sodium.randombytes_buf(32);
    const out: Recovered = {
      authKey: enc(fresh.authKey),
      kdf: fresh.kdf,
      wrapped_account_key: enc(seal(fresh.wrapKey, "account-key", accountKey)),
      recovery_wrapped_account_key: enc(seal(nextRecovery, "account-key", accountKey)),
      new_recovery_auth_key: recoveryProof(nextRecovery),
      recoveryKey: encodeRecoveryKey(nextRecovery),
    };
    sodium.memzero(fresh.wrapKey);
    sodium.memzero(nextRecovery);
    this.#accountKey = accountKey;
    return out;
  }

  /**
   * Encrypt a record's contents. The record's id is bound in, so the server can't hand back
   * one record's blob as another's; a changed blob or id fails to open.
   */
  async sealRecord(id: string, value: unknown): Promise<string> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return enc(seal(this.#accountKey, `record:${id}`, sodium.from_string(JSON.stringify(value))));
  }

  /**
   * Encrypt a file for object storage. Cut into 4 MiB pieces, each sealed with its place in the file
   * and whether it is the last bound in, so pieces can't be reordered, dropped or cut off at the end.
   */
  async sealBlob(id: string, bytes: Uint8Array): Promise<Uint8Array> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const pieces = Math.max(1, Math.ceil(bytes.length / BLOB_CHUNK));
    const out = new Uint8Array(bytes.length + pieces * BLOB_OVERHEAD);
    let at = 0;
    for (let i = 0; i < pieces; i++) {
      const sealed = seal(this.#accountKey, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * BLOB_CHUNK, (i + 1) * BLOB_CHUNK));
      out.set(sealed, at);
      at += sealed.length;
    }
    return out;
  }

  /** The reverse of `sealBlob`. Null if any piece is wrong, missing or out of place. */
  async openBlob(id: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const stride = BLOB_CHUNK + BLOB_OVERHEAD;
    const pieces = Math.max(1, Math.ceil(bytes.length / stride));
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let i = 0; i < pieces; i++) {
      const plain = open(this.#accountKey, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * stride, (i + 1) * stride));
      if (!plain) return null;
      parts.push(plain);
      total += plain.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  /** Decrypt many records at once (one trip to the worker). A record that won't open comes back as null. */
  async openRecords(items: { id: string; ciphertext: string }[]): Promise<(unknown | null)[]> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const key = this.#accountKey;
    return items.map(({ id, ciphertext }) => {
      const plain = open(key, `record:${id}`, dec(ciphertext));
      if (!plain) return null;
      try {
        return JSON.parse(sodium.to_string(plain));
      } catch {
        return null;
      }
    });
  }

  /** Forget everything. */
  lock() {
    if (this.#recoveryKey) sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = null;
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    if (this.#wrapKey) sodium.memzero(this.#wrapKey);
    this.#accountKey = null;
    this.#wrapKey = null;
  }

  isUnlocked() {
    return this.#accountKey !== null;
  }
}
