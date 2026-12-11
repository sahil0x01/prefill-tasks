import { useState, type ReactNode } from "react";
import { AuthPage, Button, FormError } from "../ui";

/**
 * Shows a new recovery key once and won't continue until the person says they've saved it.
 * Used at signup, after recovering an account, and when making a replacement key.
 */
export function RecoveryStep({
  title = "Save your recovery key",
  subtitle = "If you forget your password, this key is the only way back into your tasks. We can't recover it for you.",
  recoveryKey,
  email,
  actionLabel,
  busyLabel,
  busy,
  error,
  onConfirm,
  onBack,
}: {
  title?: string;
  subtitle?: ReactNode;
  recoveryKey: string;
  email: string;
  actionLabel: string;
  busyLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the key is on screen and can be downloaded */
    }
  }

  function download() {
    const text = `prefill Tasks recovery key\nAccount: ${email}\n\n${recoveryKey}\n\nKeep this somewhere safe and private. If you forget your password, this key is the only way to get your tasks back. prefill can't recover it for you.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "prefill-recovery-key.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AuthPage title={title} subtitle={subtitle}>
      <div className="notch bg-hair p-[1px]">
        <p data-testid="recovery-key" className="notch select-all bg-side px-4 py-4 text-center font-mono text-[14px] leading-[1.9] tracking-[0.04em] break-words">
          {recoveryKey}
        </p>
      </div>
      <div className="mt-3 flex gap-3">
        <Button variant="plain" type="button" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="plain" type="button" onClick={download}>
          Download
        </Button>
      </div>

      <label className="mt-6 flex cursor-pointer items-start gap-3 text-[14px] leading-[1.5]">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-[3px] size-4 shrink-0 accent-ink" />
        I've saved my recovery key somewhere safe.
      </label>

      <div aria-live="polite" className="mt-4">
        {error && <FormError>{error}</FormError>}
      </div>
      <div className="mt-4 flex flex-col gap-3">
        <Button type="button" disabled={!saved} busy={busy} onClick={onConfirm}>
          {busy ? busyLabel : actionLabel}
        </Button>
        <button type="button" onClick={onBack} disabled={busy} className="text-[13.5px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink">
          Back
        </button>
      </div>
    </AuthPage>
  );
}
