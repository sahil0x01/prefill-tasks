/**
 * Error reporting to a Sentry-compatible tracker (Bugsink). Off unless `VITE_SENTRY_DSN` was
 * set at build time, and then the SDK is loaded on its own so it costs nothing until needed.
 *
 * What is sent: the error, its stack, the app version, the page's origin and path, and an
 * anonymous account id. What is never sent: note text, titles, file names, keys, the address
 * bar's query or hash, breadcrumbs, request bodies, cookies or the user's email. Reports go
 * straight to the tracker; nothing passes through the Tasks API.
 */
import type * as SentryNS from "@sentry/browser";

const DSN = (import.meta.env?.VITE_SENTRY_DSN as string | undefined)?.trim() ?? "";
const ENV = (import.meta.env?.VITE_SENTRY_ENVIRONMENT as string | undefined) || (import.meta.env?.PROD ? "production" : "development");

type Sentry = typeof SentryNS;
let loaded: Promise<Sentry | null> | null = null;
let user: string | null = null;

export const reportingOn = DSN !== "";

/** `/api/records/3f2a…` → `/api/records/:id`; ids are not secret but they make every report unique. */
export const routeOf = (path: string) =>
  path
    .split("?")[0]
    .split("/")
    .map((s) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? ":id" : s))
    .join("/");

/** The one place that decides what a report may contain. */
export function scrub<E extends SentryNS.ErrorEvent>(event: E): E {
  event.breadcrumbs = undefined;
  event.extra = undefined;
  event.request = event.request?.url ? { url: location.origin + routeOf(new URL(event.request.url, location.origin).pathname) } : undefined;
  event.user = user ? { id: user } : undefined;
  event.server_name = undefined;
  return event;
}

function load(): Promise<Sentry | null> {
  if (!DSN) return Promise.resolve(null);
  loaded ??= import("@sentry/browser")
    .then((S) => {
      S.init({
        dsn: DSN,
        environment: ENV,
        release: (import.meta.env?.VITE_APP_VERSION as string | undefined) || undefined,
        // Only errors, nothing about what the person was doing.
        defaultIntegrations: false,
        integrations: [S.globalHandlersIntegration(), S.linkedErrorsIntegration(), S.dedupeIntegration()],
        maxBreadcrumbs: 0,
        beforeSend: scrub,
        // Browser noise that is not ours to fix.
        ignoreErrors: ["ResizeObserver loop", "Non-Error promise rejection captured"],
      });
      return S;
    })
    .catch(() => null);
  return loaded;
}

/** Start catching uncaught errors and rejections. Safe to call when reporting is off. */
export function startReporting() {
  void load();
}

/** Tag later reports with the signed-in account's id (never the email); null on sign-out. */
export function reportUser(id: string | null) {
  user = id;
}

/** Report an error we handled but did not expect. Resolves to the report's code, if one was sent. */
export async function report(where: string, error: unknown, tags: Record<string, string> = {}): Promise<string | undefined> {
  const S = await load();
  if (!S) return undefined;
  return S.captureException(error instanceof Error ? error : new Error(String(error)), { tags: { where, ...tags } });
}
