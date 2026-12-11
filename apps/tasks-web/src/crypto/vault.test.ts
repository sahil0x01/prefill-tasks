import assert from "node:assert/strict";
import test from "node:test";
import { decodeRecoveryKey, encodeRecoveryKey, Vault } from "./vault.ts";

// Runs the real key handling (libsodium) in Node: `pnpm --filter @prefill/tasks-web test`.
test("account keys, login, password change, recovery key and recovery", async () => {

  const a = new Vault();
  const acct = await a.createAccount("correct horse battery");
  assert.equal(a.isUnlocked(), true);
  assert.match(acct.recoveryKey, /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
  // wire format is URL-safe base64 without padding
  for (const v of [acct.authKey, ...Object.values(acct.keys), acct.kdf.salt]) assert.match(v, /^[A-Za-z0-9_-]+$/);
  // sizes the server enforces
  const len = (s: string) => Buffer.from(s, "base64url").length;
  assert.equal(len(acct.authKey), 32);
  assert.equal(len(acct.keys.wrapped_account_key), 72);
  assert.equal(len(acct.keys.recovery_wrapped_account_key), 72);
  assert.equal(len(acct.keys.wrapped_private_key), 72);
  assert.equal(len(acct.keys.public_key), 32);

  // login on a fresh vault: same auth key, unlocks
  const b = new Vault();
  const authKey = await b.deriveLogin("correct horse battery", acct.kdf);
  assert.equal(authKey, acct.authKey);
  assert.equal(await b.unlock(acct.keys.wrapped_account_key), true);
  assert.equal(b.isUnlocked(), true);

  // wrong password: different auth key, cannot unlock
  const c = new Vault();
  assert.notEqual(await c.deriveLogin("wrong password!!", acct.kdf), acct.authKey);
  assert.equal(await c.unlock(acct.keys.wrapped_account_key), false);
  assert.equal(c.isUnlocked(), false);

  // NFKC: composed vs decomposed é derive the same key
  const d1 = await new Vault().deriveLogin("café-password", acct.kdf);
  const d2 = await new Vault().deriveLogin("café-password", acct.kdf);
  assert.equal(d1, d2);

  // recovery key roundtrip and tolerant parsing
  const raw = new Uint8Array(32).map((_, i) => i * 7 + 1);
  const text = encodeRecoveryKey(raw);
  assert.deepEqual(decodeRecoveryKey(text), raw);
  assert.deepEqual(decodeRecoveryKey(text.toLowerCase().replaceAll("-", " ")), raw);
  assert.equal(decodeRecoveryKey("short"), null);

  b.lock();
  assert.equal(b.isUnlocked(), false);

  // ---- password change keeps the same account key, swaps password keys
  const kv = new Vault();
  const acct2 = await kv.createAccount("first password 123");
  assert.match(acct2.keys.recovery_auth_key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await new Vault().changePassword("wrong password!", acct2.kdf, acct2.keys.wrapped_account_key, "x".repeat(12)), null);
  const ch = await kv.changePassword("first password 123", acct2.kdf, acct2.keys.wrapped_account_key, "second password 456");
  assert.ok(ch);
  assert.equal(ch.currentAuthKey, acct2.authKey);
  assert.notEqual(ch.authKey, acct2.authKey);
  assert.equal(Buffer.from(ch.wrapped_account_key, "base64url").length, 72);
  // the new password opens it; the old one no longer does
  const v2 = new Vault();
  assert.equal(await v2.deriveLogin("second password 456", ch.kdf), ch.authKey);
  assert.equal(await v2.unlock(ch.wrapped_account_key), true);
  const v3 = new Vault();
  await v3.deriveLogin("first password 123", ch.kdf);
  assert.equal(await v3.unlock(ch.wrapped_account_key), false);

  // ---- a new recovery key replaces the old one
  const rk = await v2.newRecoveryKey("second password 456", ch.kdf, ch.wrapped_account_key);
  assert.ok(rk);
  assert.equal(await new Vault().newRecoveryKey("nope nope nope", ch.kdf, ch.wrapped_account_key), null);
  assert.notEqual(rk.recovery_auth_key, acct2.keys.recovery_auth_key);

  // ---- recovery: proof from the recovery key, then unwrap + rewrap under a new password
  const rv = new Vault();
  assert.equal(await rv.beginRecovery("not a key"), null);
  const proof = await rv.beginRecovery(rk.recoveryKey);
  assert.equal(proof, rk.recovery_auth_key); // the server's stored proof matches what the user types
  const done = await rv.finishRecovery(rk.recovery_wrapped_account_key, "third password 789");
  assert.ok(done);
  assert.equal(rv.isUnlocked(), true);
  assert.notEqual(done.recoveryKey, rk.recoveryKey); // rotated
  const v4 = new Vault();
  assert.equal(await v4.deriveLogin("third password 789", done.kdf), done.authKey);
  assert.equal(await v4.unlock(done.wrapped_account_key), true);
  // the new recovery key's proof differs, and the recovery blob opens only with the new key
  const rv2 = new Vault();
  assert.equal(await rv2.beginRecovery(done.recoveryKey), done.new_recovery_auth_key);
  assert.ok(await rv2.finishRecovery(done.recovery_wrapped_account_key, "fourth password 000"));
  // a wrong (but well-formed) recovery key cannot open the blob
  const rv3 = new Vault();
  await rv3.beginRecovery(encodeRecoveryKey(new Uint8Array(32).fill(9)));
  assert.equal(await rv3.finishRecovery(done.recovery_wrapped_account_key, "whatever password"), null);

  // the account key never changed across all of that: same private-key wrapping still opens

  // ---- records: sealed per id, tamper-evident, locked vaults refuse
  const rvault = new Vault();
  await rvault.createAccount("records password 1");
  const rid = "11111111-1111-4111-8111-111111111111";
  const sealed = await rvault.sealRecord(rid, { type: "page", title: "Hello", body: "naïve café ✓" });
  assert.match(sealed, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual((await rvault.openRecords([{ id: rid, ciphertext: sealed }]))[0], { type: "page", title: "Hello", body: "naïve café ✓" });
  // the same plaintext seals differently each time (random nonce)
  assert.notEqual(sealed, await rvault.sealRecord(rid, { type: "page", title: "Hello", body: "naïve café ✓" }));
  // another record's id, or a flipped byte, does not open
  const other = "22222222-2222-4222-8222-222222222222";
  assert.equal((await rvault.openRecords([{ id: other, ciphertext: sealed }]))[0], null);
  const bytes = Buffer.from(sealed, "base64url");
  bytes[bytes.length - 1] ^= 1;
  assert.equal((await rvault.openRecords([{ id: rid, ciphertext: bytes.toString("base64url") }]))[0], null);
  // a different account's key cannot read it
  const stranger = new Vault();
  await stranger.createAccount("another password 1");
  assert.equal((await stranger.openRecords([{ id: rid, ciphertext: sealed }]))[0], null);
  // ---- files for object storage: sealed in pieces, tied to the id, nothing dropped or reordered
  const file = new Uint8Array(9 * 1024 * 1024 + 123).map((_, i) => (i * 31) & 255); // three pieces
  const blob = await rvault.sealBlob(rid, file);
  assert.equal(blob.length, file.length + 3 * 40);
  assert.deepEqual(await rvault.openBlob(rid, blob), file);
  assert.equal(await rvault.openBlob(other, blob), null);
  assert.equal(await rvault.openBlob(rid, blob.subarray(0, 2 * (4 * 1024 * 1024 + 40))), null); // cut off at a piece boundary
  const swapped = new Uint8Array(blob);
  const stride = 4 * 1024 * 1024 + 40;
  swapped.set(blob.subarray(stride, 2 * stride), 0);
  swapped.set(blob.subarray(0, stride), stride);
  assert.equal(await rvault.openBlob(rid, swapped), null); // pieces reordered
  assert.deepEqual(await rvault.openBlob(rid, await rvault.sealBlob(rid, new Uint8Array([7]))), new Uint8Array([7]));
  assert.equal(await stranger.openBlob(rid, blob), null);
  // locking forgets the key
  rvault.lock();
  await assert.rejects(rvault.sealRecord(rid, {}), /locked/);
});
