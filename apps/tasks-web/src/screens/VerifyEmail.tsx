import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type Me } from "../api";
import { AuthPage, Button, FormError } from "../ui";

const POLL_MS = 4000;

/**
 * Shown to a signed-in, unlocked account whose email isn't confirmed yet. It checks
 * on its own, so confirming from a phone or another tab moves this one along too.
 */
export function VerifyEmail({ me, onVerified, onLogout }: { me: Me; onVerified: (me: Me) => void; onLogout: () => void }) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onVerified);
  done.current = onVerified;

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const latest = await api.me();
        if (!stopped && latest?.user.email_verified) done.current(latest);
      } catch {
        /* offline for a moment: try again on the next tick */
      }
    };
    const timer = setInterval(check, POLL_MS);
    addEventListener("focus", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      removeEventListener("focus", check);
    };
  }, []);

  async function resend() {
    if (sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      await api.resendVerification();
      setNotice("Sent. The newest link is the only one that works.");
    } catch (err) {
      setError(errorMessage(err));
    }
    setSending(false);
  }

  return (
    <AuthPage
      title="Check your email"
      subtitle={
        <>
          We sent a link to <span className="font-medium text-ink">{me.user.email}</span>. Open it to finish setting up. It expires in 24 hours.
        </>
      }
      footer={
        <>
          Wrong address?{" "}
          <button onClick={onLogout} className="font-medium text-ink underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Log out
          </button>{" "}
          and sign up again.
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14px] leading-[1.55] text-muted">
          Nothing there? Look in spam, or send it again. This page moves on by itself once the link is opened.
        </p>
        <div aria-live="polite">
          {error && <FormError>{error}</FormError>}
          {notice && <p className="border-l-2 border-ink py-0.5 pl-3 text-[13.5px] leading-[1.5]">{notice}</p>}
        </div>
        <Button type="button" variant="plain" onClick={resend} disabled={sending}>
          {sending ? "Sending…" : "Send it again"}
        </Button>
      </div>
    </AuthPage>
  );
}
