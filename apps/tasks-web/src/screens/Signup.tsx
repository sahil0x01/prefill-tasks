import { useState, type FormEvent } from "react";
import { api, errorMessage, type Me } from "../api";
import { vault, type NewAccount } from "../crypto/client";
import { AuthPage, Button, Field, FormError } from "../ui";
import { RecoveryStep } from "./RecoveryStep";

const MIN_PASSWORD = 10;

export function Signup({ onDone, goLogin }: { onDone: (me: Me) => void; goLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<NewAccount | null>(null);

  async function makeKeys(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError("The passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      // Keys are made here, in the browser; nothing is sent until the recovery key is saved.
      setAccount(await vault.createAccount(password));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  async function create() {
    if (!account || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await api.signup(email, account.authKey, account.kdf, account.keys));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      // The email is the only thing the server can reject; let them fix it.
      vault.lock();
      setAccount(null);
    }
  }

  if (account) {
    return (
      <RecoveryStep
        recoveryKey={account.recoveryKey}
        email={email}
        actionLabel="Create account"
        busyLabel="Creating…"
        busy={busy}
        error={error}
        onConfirm={create}
        onBack={() => {
          void vault.lock();
          setAccount(null);
        }}
      />
    );
  }

  return (
    <AuthPage
      title="Create your account"
      subtitle="Free: 100 MB and every feature. Your tasks are encrypted in your browser before they're saved."
      footer={
        <>
          Already have an account?{" "}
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
          <span className="mt-2 block text-[12.5px]">
            By creating an account you agree to the <a href="/terms" className="underline">Terms</a> and <a href="/privacy" className="underline">Privacy policy</a>.
          </span>
        </>
      }
    >
      <form onSubmit={makeKeys} className="flex flex-col gap-4">
        <Field label="Email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <Field
          label="Password"
          type="password"
          name="new-password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={`${MIN_PASSWORD}+ characters. We can't reset it, because we never have it.`}
        />
        <Field label="Confirm password" type="password" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
        <Button type="submit" busy={busy}>
          {busy ? "Making your keys…" : "Continue"}
        </Button>
      </form>
    </AuthPage>
  );
}
