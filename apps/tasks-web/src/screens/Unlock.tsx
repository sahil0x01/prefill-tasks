import { useState, type FormEvent } from "react";
import { errorMessage, type Me } from "../api";
import { vault } from "../crypto/client";
import { AuthPage, Button, Field, FormError } from "../ui";

/**
 * Shown when there's a session but no keys in memory (after a reload). Keys are never
 * saved in the browser, so the password is needed again, but nothing goes to the server.
 */
export function Unlock({ me, onDone, onLogout }: { me: Me; onDone: () => void; onLogout: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await vault.deriveLogin(password, me.kdf);
      if (!(await vault.unlock(me.keys.wrapped_account_key))) {
        setError("Wrong password.");
        setBusy(false);
        return;
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthPage
      title="Unlock your tasks"
      subtitle={
        <>
          Signed in as <span className="font-medium text-ink">{me.user.email}</span>. Enter your password to decrypt in this browser.
        </>
      }
      footer={
        <button onClick={onLogout} className="font-medium text-ink underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
          Log out
        </button>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        {/* Lets password managers file the password under the right account. */}
        <input type="text" name="email" autoComplete="username" value={me.user.email} readOnly hidden />
        <Field label="Password" type="password" name="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
        <Button type="submit" busy={busy}>
          {busy ? "Unlocking…" : "Unlock"}
        </Button>
      </form>
    </AuthPage>
  );
}
