import type { ReactNode } from "react";
import { Logo } from "../ui";

/**
 * Terms and privacy, public (no login). These describe what the product does today, in plain words.
 * They are a starting point, not legal advice: have them reviewed, and fill in who runs the service,
 * before taking payments. Set VITE_SUPPORT_EMAIL at build time to show a contact address.
 */
const CONTACT = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) ?? "";
const UPDATED = "December 2026";

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="enter-fade min-h-dvh">
      <header className="border-b border-hair">
        <div className="mx-auto flex h-14 max-w-[720px] items-center justify-between gap-4 px-5">
          <Logo />
          <a href="/" className="text-[13px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">Back to the app</a>
        </div>
      </header>
      <main className="mx-auto max-w-[720px] px-5 py-12 text-[15px] leading-[1.65]">
        <h1 className="text-[28px] font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 font-mono text-[12px] text-muted">Updated {UPDATED}</p>
        <div className="mt-8 flex flex-col gap-4 [&_h2]:mt-4 [&_h2]:text-[18px] [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-6">{children}</div>
      </main>
    </div>
  );
}

const contact = CONTACT ? <p>Questions: <a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p> : null;

export function Privacy() {
  return (
    <Page title="Privacy policy">
      <p>prefill Tasks is built so we can't read your tasks. This page says exactly what we do and don't hold.</p>
      <h2>What we can't see</h2>
      <p>
        Your pages, drawings, titles, folder names and the way they are organised are encrypted in your browser with a key derived from your
        password before anything is sent. We store only the encrypted result. We never receive your password or the key that decrypts your tasks.
        Searching your tasks happens in your browser, so we never see a search.
      </p>
      <h2>What we do store</h2>
      <ul>
        <li>Your email address, to sign you in and send security and verification emails.</li>
        <li>A hash of a login key derived from your password (not the password), and encrypted copies of your keys.</li>
        <li>Your encrypted records, their sizes and when they changed, so sync and storage limits work.</li>
        <li>Your plan and, if you pay, a customer and subscription reference from our payment provider.</li>
        <li>Short-lived session cookies that keep you signed in. We don't use advertising or tracking cookies.</li>
      </ul>
      <h2>Payments</h2>
      <p>Card details are entered on our payment provider's page and never reach our servers. We receive your plan status and billing period.</p>
      <h2>Email</h2>
      <p>We email you to verify your address and to tell you when your password or recovery key changes. We don't send marketing without asking.</p>
      <h2>Losing access</h2>
      <p>Because we can't decrypt your tasks, we can't recover them if you lose both your password and your recovery key. Keep your recovery key somewhere safe.</p>
      <h2>Deleting your data</h2>
      <p>You can delete your account in Account, which removes your encrypted records and account data from our servers and ends any paid plan. Backups age out on a fixed schedule.</p>
      <h2>Sharing</h2>
      <p>We don't sell your data, and we couldn't read your tasks to share them if we wanted to. We may be required to hand over the limited account data above if the law demands it.</p>
      {contact}
    </Page>
  );
}

export function Terms() {
  return (
    <Page title="Terms of service">
      <p>By creating an account you agree to these terms.</p>
      <h2>Your account</h2>
      <p>You are responsible for your password and recovery key. We can't reset your password or open your tasks without them. You must be old enough to form a contract where you live and give a real email address.</p>
      <h2>Your tasks</h2>
      <p>They are yours. You give us only the permission needed to store and sync them. Don't use the service to store or share anything unlawful, or to attack the service or other people.</p>
      <h2>Plans and storage</h2>
      <p>
        Every plan has every feature; plans differ only in storage. If you go over your limit you can still read, export and delete everything, but can't add more until
        you free space or upgrade. If a paid plan ends, your tasks stay, and the free limit applies.
      </p>
      <h2>Paying</h2>
      <p>Paid plans renew each month or year until you cancel in Manage billing. Cancelling stops the next renewal and your plan runs to the end of the period you paid for. Fees already paid are not refunded unless the law requires it or we say so. We may change prices for future renewals with notice.</p>
      <h2>Availability</h2>
      <p>We work to keep the service running and your data safe, but it is provided as is, without warranties. Export your tasks regularly. To the extent the law allows, our liability is limited to what you paid us in the previous 12 months.</p>
      <h2>Ending things</h2>
      <p>You can delete your account at any time. We may suspend accounts that break these terms or put the service at risk.</p>
      <h2>Changes</h2>
      <p>If we change these terms in a way that matters, we'll tell you before it applies.</p>
      {contact}
    </Page>
  );
}
