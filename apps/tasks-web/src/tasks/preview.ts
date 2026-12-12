import { ApiError } from "../api";
import { addDays, dayKey } from "./dates";
import type { Backend } from "./store";
import { snippet, type NotePage, type NotesSource } from "./notePages";
import { newTask, type Content } from "./types";

/**
 * Development only: the app on sample data, with no account and no server. Open
 * http://localhost:5183/today?preview. Records live unencrypted in this browser's
 * localStorage, which is why this never ships in a production build.
 */
const KEY = "prefill-tasks-preview-2";

type Row = { id: string; version: number; seq: number; deleted: boolean; data: Content | null };

function load(): { seq: number; rows: Row[] } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "");
    if (saved && Array.isArray(saved.rows)) return saved;
  } catch {
    /* first visit */
  }
  return seed();
}

function seed(): { seq: number; rows: Row[] } {
  const today = dayKey();
  const lists: [string, string][] = [
    ["prefill", "l-prefill"],
    ["Open source", "l-oss"],
    ["Learning", "l-learning"],
    ["Reading", "l-reading"],
    ["Personal", "l-personal"],
  ];
  const rows: Row[] = [];
  let seq = 0;
  const now = Date.now();
  const boards: Record<string, { sections: { id: string; name: string }[]; layout: "list" | "board" }> = {
    "l-prefill": { sections: [{ id: "backlog", name: "Backlog" }, { id: "week", name: "This week" }, { id: "doing", name: "Doing" }], layout: "board" },
  };
  lists.forEach(([name, id], i) => rows.push({ id, version: 1, seq: ++seq, deleted: false, data: { type: "list", name, pattern: i, order: i + 1, created: now + i, ...(boards[id] ?? { sections: [], layout: "list" }) } }));
  const tasks = [
    newTask({ title: "Renew the VPS plan", list: "l-personal", due: addDays(today, -2), priority: 3, tags: ["errand"] }),
    newTask({ title: "Send the Polar seller details", list: "l-prefill", section: "week", due: addDays(today, -1), priority: 2, estimate: 15 }),
    newTask({ title: "Write the tasks table migration", list: "l-prefill", section: "doing", due: today, time: "11:00", estimate: 90, priority: 2, tags: ["backend"], subtasks: [
      { id: "s1", title: "records", done: true },
      { id: "s2", title: "blobs", done: true },
      { id: "s3", title: "indexes", done: false },
      { id: "s4", title: "rollback", done: false },
      { id: "s5", title: "seed data", done: false },
    ] }),
    newTask({ title: "Pick a vLLM good first issue", list: "l-oss", due: today, priority: 1, tags: ["quick"] }),
    newTask({ title: "Pay the electricity bill", list: "l-personal", due: today, time: "18:00", estimate: 10, priority: 3, tags: ["errand"] }),
    newTask({ title: "Read DDIA, chapter 4", list: "l-reading", due: today }),
    newTask({ title: "Outline lesson 2 of the inference series", list: "l-learning", due: today, priority: 1, tags: ["deep-work"] }),
    newTask({ title: "Water the plants", list: "l-personal", due: today }),
    newTask({ title: "Ship the reminders worker", list: "l-prefill", section: "week", due: addDays(today, 2), time: "14:00", estimate: 180, tags: ["backend"] }),
    newTask({ title: "Split auth into a shared crate", list: "l-prefill", section: "backlog", estimate: 240, tags: ["backend"] }),
    newTask({ title: "Write the pricing page copy", list: "l-prefill", section: "backlog", estimate: 60, tags: ["deep-work"] }),
    newTask({ title: "Draft the Burrow landing copy", list: "", tags: ["deep-work"] }),
    newTask({ title: "Look into Postgres advisory locks", list: "" }),
    newTask({ title: "Book a haircut", list: "", tags: ["errand"] }),
    newTask({ title: "Morning run", list: "l-personal", due: today, done: Date.now() - 3 * 3600_000 }),
  ];
  tasks.forEach((t, i) => rows.push({ id: `t-${i}`, version: 1, seq: ++seq, deleted: false, data: { ...t, order: i, created: now + i } }));
  return { seq, rows };
}

/** A few Notes pages to link to, kept in this browser like the rest of the preview. */
function previewNotes(): NotesSource {
  const key = "prefill-tasks-preview-notes";
  const now = Date.now();
  const sample: NotePage[] = [
    { id: "n-paperwork", title: "Home paperwork", where: "Home · Paperwork", snippet: "Insurance policy number, renewal on 12 Dec, agent contact…", updated: now - 86400_000 },
    { id: "n-claim", title: "House insurance claim 2024", where: "Home · Paperwork", snippet: "Claim closed in March. Keep the surveyor report…", updated: now - 40 * 86400_000 },
    { id: "n-parents", title: "Insurance notes for parents", where: "Personal · Family", snippet: "Compare the three plans before renewing…", updated: now - 9 * 86400_000 },
    { id: "n-locks", title: "Postgres advisory locks", where: "Work · Reading", snippet: "pg_advisory_xact_lock is released at commit, so…", updated: now - 3 * 86400_000 },
  ];
  const load = (): NotePage[] => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") ?? sample;
    } catch {
      return sample;
    }
  };
  return {
    pages: async () => load(),
    async create(title, body) {
      const page: NotePage = { id: `n-${crypto.randomUUID()}`, title: title || "Untitled", where: "Tasks", snippet: snippet(body), updated: Date.now() };
      localStorage.setItem(key, JSON.stringify([page, ...load()]));
      return page;
    },
    href: () => "#",
  };
}

export function previewBackend(): Backend {
  const db = load();
  const save = () => localStorage.setItem(KEY, JSON.stringify(db));
  save();
  const wait = () => new Promise((r) => setTimeout(r, 120));
  return {
    async pull(since) {
      await wait();
      const records = db.rows.filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq);
      return { records: records.map((r) => ({ id: r.id, version: r.version, deleted: r.deleted, data: r.data })), next: db.seq, more: false };
    },
    async put(id, base, data) {
      await wait();
      let row = db.rows.find((r) => r.id === id);
      if ((row?.version ?? 0) !== base) throw new ApiError("version_conflict", 409);
      if (!row) db.rows.push((row = { id, version: 0, seq: 0, deleted: false, data: null }));
      row.version++;
      row.seq = ++db.seq;
      row.data = data;
      save();
      return { version: row.version, storage_used_bytes: null };
    },
    async remove(id, base) {
      await wait();
      const row = db.rows.find((r) => r.id === id);
      if (!row || row.version !== base) throw new ApiError("version_conflict", 409);
      row.deleted = true;
      row.data = null;
      row.version++;
      row.seq = ++db.seq;
      save();
      return { storage_used_bytes: null };
    },
    notes: previewNotes(),
    files: null,
  };
}

export const resetPreview = () => localStorage.removeItem(KEY);
