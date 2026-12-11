import { useState, type FormEvent } from "react";
import { api, errorMessage, type Me } from "../api";
import { vault, type Recovered } from "../crypto/client";
import { AuthPage, Button, Field, FormError } from "../ui";
import { RecoveryStep } from "./RecoveryStep";

const MIN_PASSWORD = 10;

/** Forgot the password: prove you have the recovery key, choose a new password, get a new recovery key. */
export function Recover({ onDone, goLogin }: { onDone: (me: Me) => void; goLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ proof: string; recovered: Recovered } | null>(null);

  async function check(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError("The passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const proof = await vault.beginRecovery(recoveryKey);
      if (!proof) throw new RangeError("format");
      const { recovery_wrapped_account_key } = await api.recoverStart(email, proof);
      const recovered = await vault.finishRecovery(recovery_wrapped_account_key, password);
      if (!recovered) throw new RangeError("open");
      setPending({ proof, recovered });
    } catch (err) {
      await vault.lock();
      setError(
        err instanceof RangeError && err.message === "format"
          ? "That doesn't look like a recovery key. It has 13 groups of 4 letters and numbers."
          : err instanceof RangeError
            ? "That email and recovery key don't match."
            : errorMessage(err),
      );
    }
    setBusy(false);
  }

  async function finish() {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await api.recoverFinish(email, pending.proof, pending.recovered));
    } catch (err) {
      await vault.lock();
      setError(errorMessage(err));
      setPending(null);
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <RecoveryStep
        title="Save your new recovery key"
        subtitle="Your old recovery key no longer works. Save this one before you continue."
        recoveryKey={pending.recovered.recoveryKey}
        email={email}
        actionLabel="Reset password and log in"
        busyLabel="Resetting…"
        busy={busy}
        error={error}
        onConfirm={finish}
        onBack={() => {
          void vault.lock();
          setPending(null);
        }}
      />
    );
  }

  return (
    <AuthPage
      title="Recover your account"
      subtitle="Enter the recovery key you saved when you signed up, and choose a new password. Your tasks stay exactly as they are."
      footer={
        <>
          Remembered it?{" "}
          <a
            href="/login"
            onClick={(e) => {
              e.preventDefault();
              goLogin();
            }}
            className="font-medium text-ink underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink"
          >
            Log in
          </a>
        </>
      }
    >
      <form onSubmit={check} className="flex flex-col gap-4">
        <Field label="Email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <Field
          label="Recovery key"
          type="text"
          name="recovery-key"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
          value={recoveryKey}
          onChange={(e) => setRecoveryKey(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-…"
          className="[&_input]:font-mono"
        />
        <Field label="New password" type="password" name="new-password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} hint={`${MIN_PASSWORD}+ characters.`} />
        <Field label="Confirm new password" type="password" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
        <Button type="submit" busy={busy}>
          {busy ? "Checking…" : "Continue"}
        </Button>
      </form>
    </AuthPage>
  );
}
