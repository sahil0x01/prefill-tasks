import type { Me } from "../api";
import { Logo } from "../ui";

/** Home once signed in and unlocked. The desk itself is built next; this holds its place. */
export function Desk({ me, onLogout, onOpenSecurity }: { me: Me; onLogout: () => void; onOpenSecurity: (section?: string) => void }) {
  return (
    <main className="flex min-h-dvh flex-col">
      <header className="flex h-12 items-center justify-between border-b border-hair px-4">
        <Logo />
        <nav className="flex items-center gap-4 text-[13px]">
          <button onClick={() => onOpenSecurity()} className="underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            {me.user.email}
          </button>
          <button onClick={onLogout} className="underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Log out
          </button>
        </nav>
      </header>
      <section className="grid flex-1 place-items-center px-4 text-center">
        <p className="font-mono text-[13px] text-muted">Your desk is empty.</p>
      </section>
    </main>
  );
}
