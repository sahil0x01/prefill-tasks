import { useCallback, useEffect, useState } from "react";
import { api, SESSION_ENDED, type Me } from "./api";
import { vault } from "./crypto/client";
import { Legal } from "./screens/legal-routes";
import { Login } from "./screens/Login";
import { Loading } from "./ui";
import { Recover } from "./screens/Recover";
import { Security } from "./screens/Security";
import { TasksApp } from "./tasks/Shell";
import { encrypted } from "./tasks/store";
import { previewBackend } from "./tasks/preview";
import { Signup } from "./screens/Signup";
import { Unlock } from "./screens/Unlock";
import { VerifyEmail } from "./screens/VerifyEmail";
import { VerifyLink } from "./screens/VerifyLink";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "anon" }
  /** Signed in, but the keys aren't in memory (a reload). */
  | { kind: "locked"; me: Me }
  | { kind: "ready"; me: Me };

type Page = "login" | "signup" | "recover";

const pageFromPath = (): Page => (location.pathname === "/signup" ? "signup" : location.pathname === "/recover" ? "recover" : "login");

export function App() {
  // The emailed link works without a session, so it is handled before any account state.
  if (location.pathname === "/terms") return <Legal which="terms" />;
  if (location.pathname === "/privacy") return <Legal which="privacy" />;
  if (location.pathname === "/confirm-email") return <VerifyLink kind="email-change" />;
  // Development only: the app on sample data, without an account or a server (?preview).
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("preview")) return <Preview />;
  return location.pathname === "/verify" ? <VerifyLink /> : <Main />;
}

function Preview() {
  const [backend] = useState(previewBackend);
  return <TasksApp backend={backend} remote={false} onSettings={() => alert("Settings need a signed-in account.")} />;
}

function Main() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [page, setPage] = useState<Page>(pageFromPath);
  // Coming back from the payment page: show the account, and wait a moment for the plan to change.
  const returned = new URLSearchParams(location.search).get("billing");
  const [view, setView] = useState<"home" | "security">(returned ? "security" : "home");
  const [section, setSection] = useState<string | undefined>(returned ? "plan" : undefined);

  useEffect(() => {
    const onPop = () => setPage(pageFromPath());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  // Signed out from another device: keys out of memory, back to the login screen.
  useEffect(() => {
    const ended = () => {
      void vault.lock();
      history.replaceState(null, "", "/login");
      setPage("login");
      setView("home");
      setState((s) => (s.kind === "anon" ? s : { kind: "anon" }));
    };
    addEventListener(SESSION_ENDED, ended);
    return () => removeEventListener(SESSION_ENDED, ended);
  }, []);

  const load = useCallback(() => {
    setState({ kind: "loading" });
    api.me().then(
      async (me) => {
        if (!me) return setState({ kind: "anon" });
        setState((await vault.isUnlocked()) ? { kind: "ready", me } : { kind: "locked", me });
      },
      () => setState({ kind: "error" }),
    );
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (!returned) return;
    history.replaceState(null, "", location.pathname);
    if (returned !== "success") return;
    let tries = 0;
    const timer = setInterval(() => {
      api.me().then((me) => {
        if (me) setState((s) => (s.kind === "ready" && me.plan.id !== s.me.plan.id ? { kind: "ready", me } : s));
      }).catch(() => {});
      if (++tries >= 15) clearInterval(timer);
    }, 2000);
    return () => clearInterval(timer);
  }, [returned]);

  const go = (to: Page) => {
    history.pushState(null, "", `/${to}`);
    setPage(to);
  };

  const logout = async () => {
    await vault.lock();
    await api.logout().catch(() => {});
    history.replaceState(null, "", "/login");
    setPage("login");
    setView("home");
    setState({ kind: "anon" });
  };

  switch (state.kind) {
    case "loading":
      return <Loading label="Loading" />;
    case "error":
      return (
        <main className="grid min-h-dvh place-items-center px-4 text-center text-[14.5px]">
          <div>
            <p>Couldn't reach the server.</p>
            <button onClick={load} className="mt-3 font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
              Try again
            </button>
          </div>
        </main>
      );
    case "anon": {
      const done = (me: Me) => {
        history.replaceState(null, "", "/");
        setState({ kind: "ready", me });
      };
      if (page === "signup") return <Signup onDone={done} goLogin={() => go("login")} />;
      if (page === "recover") return <Recover onDone={done} goLogin={() => go("login")} />;
      return <Login onDone={done} goSignup={() => go("signup")} goRecover={() => go("recover")} />;
    }
    case "locked":
      return <Unlock me={state.me} onDone={() => setState({ kind: "ready", me: state.me })} onLogout={logout} />;
    case "ready": {
      const { me } = state;
      if (me.user.email_verified && view === "security") {
        return <Security me={me} section={section} onBack={() => setView("home")} onChanged={(latest) => setState({ kind: "ready", me: latest })} onSignedOut={logout} />;
      }
      return me.user.email_verified ? (
        <TasksApp backend={encrypted} onSettings={() => (setSection(undefined), setView("security"))} />
      ) : (
        <VerifyEmail me={me} onVerified={(latest) => setState({ kind: "ready", me: latest })} onLogout={logout} />
      );
    }
  }
}
