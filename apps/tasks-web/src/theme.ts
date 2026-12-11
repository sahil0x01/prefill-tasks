import { useSyncExternalStore } from "react";

/** The look of the app. Colours live in CSS variables (see styles.css), so a theme is one attribute. */
export const THEMES = [
  { id: "auto", label: "Auto" },
  { id: "paper", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "dark", label: "Dark" },
  { id: "nord", label: "Nord" },
  { id: "terminal", label: "Terminal" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

const KEY = "prefill-tasks-theme";
const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const listeners = new Set<() => void>();

export function getTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(KEY);
    if (THEMES.some((t) => t.id === saved)) return saved as ThemeId;
  } catch {
    /* storage blocked: fall through to auto */
  }
  return "auto";
}

/** "auto" follows the system, so it resolves to one of the real themes. */
function resolve(id: ThemeId): Exclude<ThemeId, "auto"> {
  return id === "auto" ? (dark?.matches ? "dark" : "paper") : id;
}

export function applyTheme(id: ThemeId = getTheme()) {
  const root = document.documentElement;
  root.dataset.theme = resolve(id);
  // the browser's own chrome (mobile address bar) follows along
  const paper = getComputedStyle(root).getPropertyValue("--color-paper").trim();
  if (paper) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", paper);
}

export function setTheme(id: ThemeId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* not saved, but still applied for this visit */
  }
  applyTheme(id);
  listeners.forEach((l) => l());
}

dark?.addEventListener("change", () => {
  if (getTheme() === "auto") applyTheme("auto");
});

export function useTheme(): ThemeId {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getTheme,
    () => "auto",
  );
}
