/** What the Notes link dialog reads: pure helpers, so they can be tested without a browser. */

/** A Notes page as the link dialog shows it. Read and decrypted on this device only. */
export type NotePage = { id: string; title: string; where: string; snippet: string; updated: number };

/** Where Notes pages come from. The real one reads Notes' own records with the shared account key. */
export type NotesSource = {
  pages(): Promise<NotePage[]>;
  /** A new text page in the "Tasks" notebook, which is made if it isn't there. */
  create(title: string, body: string): Promise<NotePage>;
  /** The address that opens a page in Notes. */
  href(id: string): string;
};

export type Notebook = { type: "notebook"; name: string; parent?: string | null };

/** A line of the page to show under its title: markdown marks and links taken out. */
export function snippet(body: string, kind?: string): string {
  if (kind === "canvas") return "Drawing";
  if (kind === "pdf") return "PDF";
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 90 ? `${text.slice(0, 88).trimEnd()}…` : text;
}

/** "Home · Paperwork": the notebook and the folders above it, outermost first. */
export function wherePath(notebook: string, books: Map<string, Notebook>): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let id: string | null | undefined = notebook; id && !seen.has(id); id = books.get(id)?.parent) {
    seen.add(id);
    const b = books.get(id);
    if (!b) break;
    names.unshift(b.name);
  }
  return names.join(" · ");
}

/** Search the pages by title first, then by text; every word has to be found. */
export function searchPages(pages: NotePage[], query: string): NotePage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const recent = [...pages].sort((a, b) => b.updated - a.updated);
  if (!words.length) return recent;
  const score = (p: NotePage) => {
    const title = p.title.toLowerCase();
    const rest = `${p.where} ${p.snippet}`.toLowerCase();
    let s = 0;
    for (const w of words) {
      if (title.includes(w)) s += title.startsWith(w) ? 3 : 2;
      else if (rest.includes(w)) s += 1;
      else return 0;
    }
    return s;
  };
  return recent
    .map((p) => [p, score(p)] as const)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => p);
}

