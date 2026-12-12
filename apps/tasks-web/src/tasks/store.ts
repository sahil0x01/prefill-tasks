import { useCallback, useEffect, useReducer, useRef } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import { DEFAULT_PREFS, normalize, type Agent, type Content, type Entry, type List, type Prefs, type Task } from "./types";
import { PATTERNS, newTask, type Repeat } from "./types";
import { dayKey } from "./dates";
import { nextDue } from "./when";
import { notesSource, type NotesSource } from "./notes";
import { fileStore, type FileStore } from "./files";

export type Status = "loading" | "ready" | "error";
/** `offline` means a write is waiting to retry; `error` carries why the server refused it. */
export type SaveState = { kind: "saved" } | { kind: "saving" } | { kind: "offline" } | { kind: "error"; message: string };

const SAVE_DELAY_MS = 400;
const RETRY_MS = 5000;
const POLL_MS = 15000;

/** Where records come from and go to. The real one encrypts; the preview one keeps them in this browser. */
export type Backend = {
  pull(since: number): Promise<{ records: { id: string; version: number; deleted: boolean; data: unknown }[]; next: number; more: boolean }>;
  put(id: string, baseVersion: number, data: Content): Promise<{ version: number; storage_used_bytes: number | null }>;
  remove(id: string, baseVersion: number): Promise<{ storage_used_bytes: number | null }>;
  /** Notes pages to link tasks to. */
  notes: NotesSource;
  /** Where attached files are kept, or null where files can't be kept. */
  files: FileStore | null;
};

/** The account's records, sealed with its key in the crypto worker before they leave the tab. */
export const encrypted: Backend = {
  async pull(since) {
    const page = await api.listRecords(since);
    const live = page.records.filter((r) => !r.deleted);
    const opened = await vault.openRecords(live.map((r) => ({ id: r.id, ciphertext: r.ciphertext })));
    const byId = new Map(live.map((r, i) => [r.id, opened[i]]));
    return { records: page.records.map((r) => ({ id: r.id, version: r.version, deleted: r.deleted, data: byId.get(r.id) ?? null })), next: page.next, more: page.more };
  },
  async put(id, base, data) {
    return api.putRecord(id, base, await vault.sealRecord(id, data));
  },
  remove: (id, base) => api.deleteRecord(id, base),
  notes: notesSource,
  files: fileStore,
};

/**
 * The lists and tasks of one signed-in, unlocked account.
 *
 * - Everything is decrypted in the worker and held in memory only.
 * - A change shows at once and is saved a moment later.
 * - Each write names the version it started from. When another device saved first, its
 *   version is taken and only the fields changed here are put back on top: completing a task
 *   on the phone while renaming it on the laptop keeps both.
 * - A poll, and coming back to the tab or online, pull what other devices changed.
 */
export function useTasks(backend: Backend, onUsage?: (bytes: number) => void) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [state, setState] = useReducer(
    (s: { status: Status; save: SaveState; error: string | null }, patch: Partial<{ status: Status; save: SaveState; error: string | null }>) => ({ ...s, ...patch }),
    { status: "loading" as Status, save: { kind: "saved" } as SaveState, error: null },
  );

  const entries = useRef(new Map<string, Entry>());
  /** Per record, the fields changed here and not yet confirmed by the server. */
  const dirty = useRef(new Map<string, Partial<Content>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const chains = useRef(new Map<string, Promise<void>>());
  const cursor = useRef(0);
  /** The next copy each just-finished repeating task made, so Undo can take it back. */
  const spawned = useRef(new Map<string, { next: string; repeat: Repeat }>());
  const usage = useRef(onUsage);
  usage.current = onUsage;
  const reportedOpen = useRef(false);
  const touch = () => bump();
  const used = (bytes: number | null) => bytes !== null && usage.current?.(bytes);

  const pull = useCallback(async () => {
    for (;;) {
      const page = await backend.pull(cursor.current);
      let unreadable = 0;
      for (const r of page.records) {
        const pending = dirty.current.get(r.id);
        if (r.deleted) {
          entries.current.delete(r.id);
          dirty.current.delete(r.id);
          continue;
        }
        const data = normalize(r.data);
        if (!data) {
          unreadable++;
          continue;
        }
        const mine = entries.current.get(r.id);
        if (mine && mine.version >= r.version) continue; // our own write coming back
        // Their version, with anything changed here and not yet saved put back on top.
        entries.current.set(r.id, { id: r.id, version: r.version, data: pending ? ({ ...data, ...pending } as Content) : data });
      }
      if (unreadable && !reportedOpen.current) {
        // Only the count is sent, never anything about the records.
        reportedOpen.current = true;
        void report("sync", new Error("records did not open"), { count: String(unreadable) });
      }
      cursor.current = page.next;
      if (!page.more) break;
    }
    touch();
  }, [backend]);

  useEffect(() => {
    let stopped = false;
    const sync = () => pull().catch(() => {});
    pull().then(
      () => !stopped && setState({ status: "ready" }),
      (e) => !stopped && setState({ status: "error", error: errorMessage(e) }),
    );
    const timer = setInterval(sync, POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && sync();
    addEventListener("focus", sync);
    addEventListener("online", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      removeEventListener("focus", sync);
      removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", onVisible);
      timers.current.forEach(clearTimeout);
    };
  }, [pull]);

  const writeOnce = useCallback(
    async (id: string) => {
      const patch = dirty.current.get(id);
      const entry = entries.current.get(id);
      if (!patch || !entry) return;
      const sent = entry.data;
      setState({ save: { kind: "saving" } });
      try {
        const res = await backend.put(id, entry.version, sent);
        used(res.storage_used_bytes);
        const now = entries.current.get(id);
        if (now) now.version = res.version;
        // Changed again while this was in flight? Keep those fields pending and save again.
        if (dirty.current.get(id) === patch) dirty.current.delete(id);
        else schedule(id);
        setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
      } catch (e) {
        if (e instanceof ApiError && e.code === "version_conflict") {
          // Another device saved first: take theirs, keep our changed fields, try again.
          await pull().catch(() => {});
          if (entries.current.has(id)) void flush(id);
          else dirty.current.delete(id);
        } else if (e instanceof ApiError && e.code === "record_deleted") {
          entries.current.delete(id);
          dirty.current.delete(id);
          setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
        } else if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
          // Refused for good (out of storage, unverified…): keep the change here, say why.
          setState({ save: { kind: "error", message: errorMessage(e) } });
        } else {
          setState({ save: { kind: "offline" } });
          timers.current.set(id, setTimeout(() => void flush(id), RETRY_MS));
        }
      }
      touch();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend, pull],
  );

  /** Writes to one record go one after another, so versions never race. */
  function flush(id: string): Promise<void> {
    const next = (chains.current.get(id) ?? Promise.resolve()).then(() => writeOnce(id));
    chains.current.set(id, next);
    return next;
  }

  function schedule(id: string) {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => void flush(id), SAVE_DELAY_MS));
  }

  function change<T extends Content>(id: string, patch: Partial<T>) {
    const entry = entries.current.get(id);
    if (!entry) return;
    const stamp = entry.data.type === "task" ? { updated: Date.now() } : {};
    const full = { ...patch, ...stamp } as Partial<Content>;
    entry.data = { ...entry.data, ...full } as Content;
    dirty.current.set(id, { ...dirty.current.get(id), ...full });
    setState({ save: { kind: "saving" } });
    touch();
    schedule(id);
  }

  function create(data: Content, id: string = crypto.randomUUID()): string {
    entries.current.set(id, { id, version: 0, data });
    dirty.current.set(id, { ...data });
    setState({ save: { kind: "saving" } });
    touch();
    void flush(id);
    return id;
  }

  async function remove(id: string) {
    clearTimeout(timers.current.get(id));
    await chains.current.get(id); // let a save in flight land first, so the version is right
    const entry = entries.current.get(id);
    entries.current.delete(id);
    dirty.current.delete(id);
    touch();
    if (!entry || entry.version === 0) return;
    try {
      used((await backend.remove(id, entry.version)).storage_used_bytes);
    } catch (e) {
      if (e instanceof ApiError && e.code === "version_conflict") {
        // Changed on another device since: bring it back rather than delete something unseen.
        cursor.current = 0;
      } else {
        setState({ save: { kind: "error", message: errorMessage(e) } });
      }
      await pull().catch(() => {});
    }
  }

  const all = [...entries.current.values()];
  const tasks = all.filter((e): e is Entry<Task> => e.data.type === "task");
  const lists = all.filter((e): e is Entry<List> => e.data.type === "list");
  const agents = all.filter((e): e is Entry<Agent> => e.data.type === "agent").sort((a, b) => a.data.created - b.data.created);
  // One prefs record; if two devices each made one before syncing, the oldest id wins.
  const prefsEntry = all.filter((e): e is Entry<Prefs> => e.data.type === "prefs").sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const prefs = prefsEntry?.data ?? DEFAULT_PREFS;

  return {
    ...state,
    tasks,
    lists,
    agents,
    prefs,
    editAgent: (id: string, patch: Partial<Agent>) => change<Agent>(id, patch),
    /** Revoking deletes the record; the app on that computer stops at the next call. */
    revokeAgent: (id: string) => remove(id),
    /**
     * Takes back what an agent did: an added task is deleted, a completed one reopened (with
     * the next repeat taken back and its files returned). Returns why not, when it can't.
     */
    undoAgent: (agentId: string, at: number): string | null => {
      const a = entries.current.get(agentId)?.data;
      if (!a || a.type !== "agent") return "That agent is gone.";
      const entry = a.activity.find((x) => x.at === at);
      if (!entry?.undo || entry.undone) return null;
      const mark = () => change<Agent>(agentId, { activity: a.activity.map((x) => (x.at === at ? { ...x, undone: true } : x)) });
      const t = entries.current.get(entry.undo.task)?.data;
      if (entry.undo.kind === "added") {
        if (!t || t.type !== "task") return (mark(), null);
        if (t.files.length) return "That task has files now. Delete it from the task itself.";
        void remove(entry.undo.task);
        mark();
        return null;
      }
      if (!t || t.type !== "task") return "That task was deleted since.";
      const nextId = entry.undo.next;
      const next = nextId ? entries.current.get(nextId)?.data : undefined;
      if (nextId && next && next.type === "task") {
        if (next.done !== null) return "The next repeat is already done, so this can't be undone here.";
        void remove(nextId);
        change<Task>(entry.undo.task, { done: null, repeat: next.repeat, files: next.files });
      } else if (t.done !== null) change<Task>(entry.undo.task, { done: null });
      mark();
      return null;
    },
    setPrefs: (patch: Partial<Prefs>) => {
      if (prefsEntry) change<Prefs>(prefsEntry.id, patch);
      else create({ ...DEFAULT_PREFS, ...patch });
    },
    retry: () => {
      setState({ status: "loading" });
      pull().then(
        () => setState({ status: "ready" }),
        (e) => setState({ status: "error", error: errorMessage(e) }),
      );
    },
    addTask: (fields: Partial<Task> & { title: string }) => create(newTask(fields)),
    editTask: (id: string, patch: Partial<Task>) => change<Task>(id, patch),
    /**
     * Completing stamps the time; undoing clears it. Finishing a repeating task makes the next
     * one, which takes the repeat with it; undoing straight away takes that one back.
     */
    setDone: (id: string, done: boolean) => {
      const t = entries.current.get(id)?.data;
      if (!t || t.type !== "task") return;
      if (done && t.done === null && t.repeat) {
        const from = t.due ?? dayKey();
        const copy = newTask({
          ...t,
          due: nextDue(from, t.repeat),
          done: null,
          subtasks: t.subtasks.map((s) => ({ ...s, done: false })),
        });
        spawned.current.set(id, { next: create(copy), repeat: t.repeat });
        // The files go on with the next one, so no two tasks share a stored file.
        change<Task>(id, { done: Date.now(), repeat: null, files: [] });
        return;
      }
      const made = spawned.current.get(id);
      if (!done && made) {
        spawned.current.delete(id);
        const next = entries.current.get(made.next)?.data;
        const files = next && next.type === "task" ? next.files : [];
        if (next && next.type === "task" && next.done === null) void remove(made.next);
        change<Task>(id, { done: null, repeat: made.repeat, files });
        return;
      }
      change<Task>(id, { done: done ? Date.now() : null });
    },
    removeTask: remove,
    /**
     * Adds what an export file holds, as new records beside what's here: lists by name (an
     * existing list with the same name is reused), then their tasks. Returns how many tasks.
     */
    importAll: (data: { lists: List[]; listIds: string[]; tasks: Task[] }) => {
      const byName = new Map(lists.map((l) => [l.data.name.trim().toLowerCase(), l.id]));
      const map = new Map<string, string>();
      let order = Math.max(0, ...lists.map((l) => l.data.order));
      data.lists.forEach((l, i) => {
        const name = l.name.trim().toLowerCase();
        const id = byName.get(name) ?? create({ ...l, order: ++order, created: l.created || Date.now() });
        byName.set(name, id);
        map.set(data.listIds[i], id);
      });
      // Files are kept per account, so an import keeps their names out rather than point at nothing.
      for (const t of data.tasks) create(newTask({ ...t, list: map.get(t.list) ?? "", files: [] }));
      return data.tasks.length;
    },
    addList: (name: string) => {
      const order = Math.max(0, ...lists.map((l) => l.data.order)) + 1;
      return create({ type: "list", name, pattern: lists.length % PATTERNS.length, order, created: Date.now(), sections: [], layout: "list" });
    },
    renameList: (id: string, name: string) => change<List>(id, { name }),
    editList: (id: string, patch: Partial<List>) => change<List>(id, patch),
    /** Deleting a list keeps its tasks: they go back to the Inbox. */
    removeList: async (id: string) => {
      for (const t of tasks) if (t.data.list === id) change<Task>(t.id, { list: "" });
      await remove(id);
    },
  };
}

export type Tasks = ReturnType<typeof useTasks>;
