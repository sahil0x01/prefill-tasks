import { useEffect, useRef, useState, type ReactNode } from "react";
import { PRODUCT as P } from "./content";

export function App() {
  useReveal();
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
      >
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Hero />
        <Tour />
        <Screens />
        <YouVsServer />
        <PartOfPrefill />
        <Pricing />
        <Hosting />
        <Faq />
        <Join />
      </main>
      <Footer />
    </>
  );
}

/* ── helpers ─────────────────────────────────────────────────────── */

function useReveal() {
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px" },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-5 sm:px-8 ${className}`}>{children}</div>;
}

function H2({ children }: { children: ReactNode }) {
  return <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] sm:text-[32px]">{children}</h2>;
}

/** Notched window with a hard shadow, used for the video and screenshots. */
function Frame({ children, bar = true }: { children: ReactNode; bar?: boolean }) {
  return (
    <div className="hard-shadow">
      <div className="notch bg-ink p-[1px]">
        <div className="notch overflow-hidden bg-paper">
          {bar && (
            <div aria-hidden className="flex h-7 items-center gap-1.5 border-b border-hair bg-side px-3">
              <span className="size-[7px] bg-ink/25" />
              <span className="size-[7px] bg-ink/25" />
              <span className="size-[7px] bg-ink/25" />
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/** The app is on the same host as this page (/login, /signup, ...); in development it is a separate server. */
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? (import.meta.env.DEV ? P.devAppUrl : "");
/** The app's own sign-in pages use the shared prefill account, so one account opens every app. */
const SIGNUP_URL = `${APP_URL}/signup`;
const LOGIN_URL = `${APP_URL}/login`;
const HOME_URL = "https://prefill.here";

/** The main action: a solid pixel button. */
function GetStarted({ children = "Get started for free", tone = "light", className = "" }: { children?: ReactNode; tone?: "light" | "dark"; className?: string }) {
  const dark = tone === "dark";
  return (
    <span className={`px-btn inline-block ${className}`} style={{ filter: `drop-shadow(2px 2px 0 ${dark ? "var(--color-paper)" : "var(--color-ink)"})` }}>
      <a href={SIGNUP_URL} className={`notch-sm inline-block px-5 py-2.5 text-[14px] font-medium ${dark ? "bg-paper text-ink" : "bg-ink text-paper"}`}>
        {children}
      </a>
    </span>
  );
}

function SignIn({ tone = "light" }: { tone?: "light" | "dark" }) {
  return (
    <a href={LOGIN_URL} className={`text-[14px] font-medium underline decoration-2 underline-offset-4 ${tone === "dark" ? "decoration-paper/30 hover:decoration-paper" : "decoration-hair hover:decoration-ink"}`}>
      Sign in with prefill
    </a>
  );
}

/* ── header ──────────────────────────────────────────────────────── */

const REPO_URL = P.repo;

function GitHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function Logo() {
  return (
    <span className="flex items-center gap-2">
      <a href={HOME_URL} className="flex items-center gap-2" aria-label="prefill home">
        <img src="/favicon.svg" alt="" width={20} height={20} className="[image-rendering:pixelated]" />
        <span className="text-[16px] font-semibold tracking-tight">prefill</span>
      </a>
      <a href="#" className="text-[16px] font-semibold tracking-tight text-muted transition-colors duration-100 hover:text-ink">
        {P.name}
      </a>
    </span>
  );
}

function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-hair bg-paper/90 backdrop-blur-sm">
      <Container className="flex h-14 items-center justify-between gap-6">
        <Logo />
        <div className="flex items-center gap-6">
          <nav aria-label="Sections" className="hidden items-center gap-6 md:flex">
            <a href="#pricing" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              Pricing
            </a>
            <a href="#hosting" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              Self-hosting
            </a>
            <a href="#faq" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              FAQ
            </a>
          </nav>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Source code on GitHub"
            title="Source code on GitHub"
            className="notch-sm grid size-8 place-items-center text-ink transition-colors duration-100 hover:bg-side"
          >
            <GitHubIcon />
          </a>
          <a href={LOGIN_URL} className="hidden text-[13px] text-muted transition-colors duration-100 hover:text-ink sm:inline">
            Sign in
          </a>
          <span className="px-btn" style={{ filter: "drop-shadow(2px 2px 0 var(--color-ink))" }}>
            <a href={SIGNUP_URL} className="notch-sm inline-block bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper">
              Get started free
            </a>
          </span>
        </div>
      </Container>
    </header>
  );
}

/* ── hero ────────────────────────────────────────────────────────── */

function DemoVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      v.pause();
      v.controls = true;
    } else {
      v.play().catch(() => (v.controls = true));
    }
  }, []);
  return (
    <video ref={ref} className="block aspect-[16/9] w-full bg-paper" poster="/demo/hero-poster.jpg" muted loop playsInline preload="metadata" aria-label={P.heroLabel}>
      <source src="/demo/hero.webm" type="video/webm" />
      <source src="/demo/hero.mp4" type="video/mp4" />
    </video>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-hair">
      <div aria-hidden className="dot-grid absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_60%)]" />
      <Container className="relative pt-16 pb-20 sm:pt-24 sm:pb-28">
        <div className="mx-auto flex max-w-[640px] flex-col items-center text-center">
          <h1 className="text-[44px] leading-[1.04] font-semibold tracking-[-0.035em] text-balance sm:text-[64px]">{P.headline}</h1>
          <p className="mt-5 max-w-[480px] text-[18px] leading-[1.6] text-pretty text-muted">{P.lead}</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
            <GetStarted />
            <SignIn />
          </div>
          <p className="mt-4 max-w-[420px] text-[13px] text-muted">{P.underButtons}</p>
        </div>
        <div className="mx-auto mt-14 max-w-[1080px] sm:mt-20">
          <Frame>
            <DemoVideo />
          </Frame>
        </div>
      </Container>
    </section>
  );
}

/* ── tour ────────────────────────────────────────────────────────── */

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Tour() {
  const ref = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const chapters = P.tour.chapters;
  const current = chapters.reduce((at, c, i) => (now >= c.t - 0.05 ? i : at), 0);
  const jump = (t: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };
  return (
    <section id="tour" className="border-b border-hair py-20 sm:py-28">
      <Container>
        <div className="reveal mb-10 max-w-[620px]">
          <H2>{P.tour.title}</H2>
          <p className="mt-4 text-[17px] leading-[1.6] text-pretty text-muted">{P.tour.text}</p>
        </div>
        <div className="reveal grid items-start gap-8 lg:grid-cols-[1fr_250px]">
          <Frame>
            <video
              ref={ref}
              className="block aspect-[16/9] w-full bg-paper"
              poster="/demo/walkthrough-poster.jpg"
              controls
              playsInline
              preload="none"
              onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
              aria-label={`A recorded tour of prefill ${P.name}`}
            >
              <source src="/demo/walkthrough.webm" type="video/webm" />
              <source src="/demo/walkthrough.mp4" type="video/mp4" />
            </video>
          </Frame>
          <ol aria-label="Chapters" className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-1">
            {chapters.map((c, i) => (
              <li key={c.t}>
                <button
                  type="button"
                  onClick={() => jump(c.t)}
                  aria-current={i === current ? "step" : undefined}
                  className={`flex w-full items-baseline gap-3 border-l-2 py-1.5 pl-3 text-left text-[14px] transition-colors ${
                    i === current ? "border-ink font-medium text-ink" : "border-hair text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  <span className="w-9 shrink-0 font-mono text-[12px] tabular-nums opacity-70">{clock(c.t)}</span>
                  <span>{c.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </section>
  );
}

/* ── screens ─────────────────────────────────────────────────────── */

function Screens() {
  return (
    <section className="border-b border-hair bg-side py-20 sm:py-28">
      <Container>
        <div className="reveal mb-12">
          <H2>{P.features.title}</H2>
        </div>
        <div className="grid gap-x-8 gap-y-12 md:grid-cols-3">
          {P.features.items.map((f) => (
            <figure key={f.title} className="reveal">
              <Frame bar={false}>
                <img src={f.shot} alt={f.alt} loading="lazy" width={1600} height={900} className="block h-auto w-full" />
              </Frame>
              <figcaption className="mt-4">
                <span className="block text-[15px] font-medium">{f.title}</span>
                <span className="mt-1 block text-[14px] leading-[1.55] text-muted">{f.text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── you vs server ───────────────────────────────────────────────── */

function YouVsServer() {
  return (
    <section className="border-b border-hair py-20 sm:py-28">
      <Container className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="reveal">
          <H2>What the server sees</H2>
          <ol className="mt-8 space-y-5">
            {P.steps.map((s, i) => (
              <li key={s} className="flex items-baseline gap-4 text-[17px] leading-[1.5]">
                <span className="font-mono text-[13px] text-muted">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>
        <div className="reveal">
          <Frame bar={false}>
            <dl className="grid sm:grid-cols-2">
              <div className="p-6">
                <dt className="font-mono text-[12px] text-muted">You</dt>
                <dd className="mt-3 text-[15px] leading-[1.65]">{P.example}</dd>
              </div>
              <div className="border-t border-hair bg-side p-6 sm:border-t-0 sm:border-l">
                <dt className="font-mono text-[12px] text-muted">The server</dt>
                <dd className="mt-3 font-mono text-[13px] leading-[1.9] break-all text-muted">q7Vx2LmN0c9aRkT4ePz8uWbHs1YdGj6fQ3oIvC5tXnMaE7rKpD2wSyJ4hLzU8bN0gAfVqO</dd>
              </div>
            </dl>
          </Frame>
        </div>
      </Container>
    </section>
  );
}

/* ── part of prefill ─────────────────────────────────────────────── */

const SUITE = [
  { name: "Notes", host: "notes.prefill.here" },
  { name: "Journal", host: "journal.prefill.here" },
  { name: "Tasks", host: "tasks.prefill.here" },
];

function PartOfPrefill() {
  return (
    <section id="prefill" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
        <div className="reveal">
          <H2>Part of prefill</H2>
          <p className="mt-3 max-w-[440px] text-[16px] leading-[1.6] text-muted">
            Your prefill account opens every prefill app. One password, one key, and the same lock on everything.
          </p>
          <a href={HOME_URL} className="mt-6 inline-block text-[14px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            See all prefill apps
          </a>
        </div>
        <ul className="reveal grid gap-4 sm:grid-cols-3">
          {SUITE.map((app) => {
            const here = app.name === P.name;
            return (
              <li key={app.name} className={`notch flex p-[1px] ${here ? "bg-ink" : "bg-hair"}`}>
                <a href={here ? "#" : `https://${app.host}`} aria-current={here ? "page" : undefined} className={`notch flex w-full flex-col gap-1 p-5 ${here ? "bg-paper" : "bg-side hover:bg-paper"}`}>
                  <span className="text-[20px] font-semibold tracking-[-0.02em]">{app.name}</span>
                  <span className="font-mono text-[12px] text-muted">{app.host}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}

/* ── pricing ─────────────────────────────────────────────────────── */

type Tier = {
  name: string;
  storage: string;
  /** Whole dollars, or null while the price isn't set. */
  monthly: number | null;
  yearly: number | null;
  note: string;
};

// Keep in step with the `plans` table in prefill-accounts (apps/accounts-api/migrations), which
// bills every prefill app. Polar's two products charge these amounts.
const TIERS: Tier[] = [
  { name: "Free", storage: "100 MB", monthly: 0, yearly: 0, note: "Plenty for text. Every feature included." },
  { name: "prefill", storage: "100 GB", monthly: 5, yearly: 50, note: "For photos, video, files and years of attachments." },
];

function Price({ tier, yearly }: { tier: Tier; yearly: boolean }) {
  if (tier.monthly === 0) {
    return (
      <p className="mt-5 flex items-baseline gap-1.5">
        <span className="text-[36px] leading-none font-semibold tracking-tight">$0</span>
        <span className="text-[14px] text-muted">forever</span>
      </p>
    );
  }
  if (tier.monthly === null || tier.yearly === null) {
    return (
      <p className="mt-5">
        <span className="block text-[20px] leading-[36px] font-semibold tracking-tight">Price coming soon</span>
        <span className="mt-1.5 block min-h-5 text-[13px] text-muted">monthly or yearly</span>
      </p>
    );
  }
  const perMonth = yearly ? tier.yearly / 12 : tier.monthly;
  return (
    <p className="mt-5">
      <span className="flex items-baseline gap-1.5">
        <span className="text-[36px] leading-none font-semibold tracking-tight">${Number.isInteger(perMonth) ? perMonth : perMonth.toFixed(2)}</span>
        <span className="text-[14px] text-muted">/ month</span>
      </span>
      <span className="mt-1.5 block min-h-5 text-[13px] text-muted">
        {yearly ? `$${tier.yearly} billed yearly, 2 months free` : "billed monthly"}
      </span>
    </p>
  );
}

function Pricing() {
  const [yearly, setYearly] = useState(true);
  return (
    <section id="pricing" className="border-b border-hair py-20 sm:py-28">
      <Container>
        <div className="reveal flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <H2>One plan for every prefill app</H2>
            <p className="mt-3 max-w-[480px] text-[16px] leading-[1.6] text-muted">
              Every plan has every feature and covers Notes, Journal and Tasks, with storage shared between them. You manage it in your prefill account.
            </p>
          </div>
          <div role="group" aria-label="Billing period" className="notch-sm flex self-start bg-hair p-[1px] sm:self-auto">
            {[
              { value: true, label: "Yearly" },
              { value: false, label: "Monthly" },
            ].map(({ value, label }) => (
              <button
                key={label}
                aria-pressed={yearly === value}
                onClick={() => setYearly(value)}
                className={`notch-sm px-4 py-1.5 text-[13px] transition-colors duration-100 ${
                  yearly === value ? "bg-ink text-paper" : "bg-paper text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {TIERS.map((tier) => (
            <div key={tier.name} className="reveal notch flex bg-ink p-[1px]">
              <div className="notch flex flex-1 flex-col bg-paper p-7">
                <p className="text-[15px] font-semibold">{tier.name}</p>
                <Price tier={tier} yearly={yearly} />
                <p className="mt-6 border-t border-hair pt-5 font-mono text-[13px]">{tier.storage} of storage</p>
                <p className="mt-2 text-[14px] leading-[1.55] text-muted">{tier.note}</p>
                <a href={SIGNUP_URL} className="mt-7 self-start text-[14px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
                  {tier.monthly === 0 ? "Get started free" : "Start free, upgrade later"}
                </a>
              </div>
            </div>
          ))}
        </div>
        <p className="reveal mt-6 text-[13px] leading-[1.6] text-muted">
          Prices in US dollars. If you go over your storage you can still read, export and
          delete everything; you just can't add more until you upgrade or free up space.
        </p>
      </Container>
    </section>
  );
}

function Hosting() {
  return (
    <section id="hosting" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid items-center gap-8 md:grid-cols-[1fr_1.2fr]">
        <div className="reveal">
          <H2>Or host it yourself</H2>
          <p className="mt-3 max-w-[420px] text-[16px] leading-[1.6] text-muted">The same code runs on your own server, next to the prefill account service.</p>
        </div>
        <div className="reveal notch bg-ink p-[1px]">
          <div className="notch flex h-full flex-col bg-ink p-7 text-paper sm:p-9">
            <p className="text-[22px] font-semibold tracking-tight">Free and MIT licensed</p>
            <p className="mt-1 text-[15px] text-paper/60">
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="underline decoration-paper/30 underline-offset-4 hover:decoration-paper">
                Code on GitHub
              </a>
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ── faq ─────────────────────────────────────────────────────────── */

const FAQ = P.faq;

function Faq() {
  return (
    <section id="faq" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid gap-8 md:grid-cols-[1fr_1.6fr]">
        <div className="reveal">
          <H2>Questions</H2>
        </div>
        <div className="reveal border-t border-ink">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group border-b border-hair">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-4 text-[16px] font-medium [&::-webkit-details-marker]:hidden">
                {q}
                <span aria-hidden className="font-mono text-[16px] text-muted group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="pb-5 text-[15px] leading-[1.65] text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── join + footer ───────────────────────────────────────────────── */

function Join() {
  return (
    <section id="join" className="bg-ink py-20 text-paper sm:py-28">
      <Container className="flex flex-col items-center text-center">
        <H2>{P.closing}</H2>
        <p className="mt-3 text-[16px] text-paper/60">A free prefill account takes a minute. Your password never leaves your browser.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
          <GetStarted tone="dark" />
          <SignIn tone="dark" />
        </div>
      </Container>
    </section>
  );
}

function Footer() {
  return (
    <footer className="py-10">
      <Container className="flex flex-col gap-3 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <Logo />
        <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href={`${APP_URL}/terms`} className="transition-colors duration-100 hover:text-ink">Terms</a>
          <a href={`${APP_URL}/privacy`} className="transition-colors duration-100 hover:text-ink">Privacy</a>
          <a href={HOME_URL} className="transition-colors duration-100 hover:text-ink">All apps</a>
        </nav>
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 transition-colors duration-100 hover:text-ink">
          <GitHubIcon size={15} />
          Source on GitHub
        </a>
      </Container>
    </footer>
  );
}
