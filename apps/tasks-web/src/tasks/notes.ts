import { api } from "../api";
import { vault } from "../crypto/client";
import { snippet, wherePath, type Notebook, type NotePage, type NotesSource } from "./notePages";

export { searchPages, snippet, type NotePage, type NotesSource } from "./notePages";

/** The two kinds of Notes record that matter here; files, pictures and drawings' images are skipped. */
type Page = { type: "page"; notebook: string; title: string; body: string; kind?: "canvas" | "pdf"; updated: number };

export const NOTES_URL = "https://notes.prefill.here";
const NOTEBOOK = "Tasks";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * Notes' records, pulled once and then only what changed. They're decrypted in the crypto
 * worker with the same account key Tasks uses, and held in memory only.
 */
function encryptedNotes(): NotesSource {
  const books = new Map<string, Notebook>();
  const pages = new Map<string, Page & { version: number }>();
  let cursor = 0;
  let pulling: Promise<void> | null = null;

  async function pull() {
    for (;;) {
      const page = await api.notesRecords(cursor);
      const live = page.records.filter((r) => !r.deleted);
      const opened = await vault.openRecords(live.map((r) => ({ id: r.id, ciphertext: r.ciphertext })));
      const byId = new Map(live.map((r, i) => [r.id, opened[i]]));
      for (const r of page.records) {
        books.delete(r.id);
        pages.delete(r.id);
        const v = byId.get(r.id);
        if (r.deleted || !isObj(v)) continue;
        if (v.type === "notebook" && typeof v.name === "string") books.set(r.id, v as Notebook);
        if (v.type === "page" && typeof v.title === "string" && typeof v.body === "string" && typeof v.notebook === "string")
          pages.set(r.id, { ...(v as Page), version: r.version });
      }
      cursor = page.next;
      if (!page.more) return;
    }
  }
  const fresh = () => (pulling ??= pull().finally(() => (pulling = null)));
  const view = (id: string, p: Page): NotePage => ({
    id,
    title: p.title || "Untitled",
    where: wherePath(p.notebook, books),
    snippet: snippet(p.body, p.kind),
    updated: typeof p.updated === "number" ? p.updated : 0,
  });

  return {
    async pages() {
      await fresh();
      return [...pages].map(([id, p]) => view(id, p));
    },
    async create(title, body) {
      await fresh();
      const now = Date.now();
      let book = [...books].find(([, b]) => b.name === NOTEBOOK && !b.parent)?.[0];
      if (!book) {
        book = crypto.randomUUID();
        const nb = { type: "notebook", name: NOTEBOOK, cover: 0, created: now, parent: null } as const;
        await api.putNotesRecord(book, 0, await vault.sealRecord(book, nb));
        books.set(book, nb);
      }
      const id = crypto.randomUUID();
      const page = { type: "page", notebook: book, title, body, created: now, updated: now } as const;
      const res = await api.putNotesRecord(id, 0, await vault.sealRecord(id, page));
      pages.set(id, { ...page, version: res.version });
      return view(id, page);
    },
    href: (id) => `${NOTES_URL}/?page=${encodeURIComponent(id)}`,
  };
}

export const notesSource = encryptedNotes();
