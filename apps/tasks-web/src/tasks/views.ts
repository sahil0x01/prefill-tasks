import { sameDay } from "./dates.ts";
import type { Entry, List, Task } from "./types.ts";

export type View =
  | { kind: "today" }
  | { kind: "inbox" }
  | { kind: "upcoming" }
  | { kind: "logbook" }
  | { kind: "list"; id: string }
  | { kind: "tag"; name: string }
  | { kind: "lists" };

export function viewPath(v: View): string {
  switch (v.kind) {
    case "list":
      return `/lists/${v.id}`;
    case "tag":
      return `/tags/${encodeURIComponent(v.name)}`;
    default:
      return `/${v.kind}`;
  }
}

export function viewFromPath(path: string): View {
  const [, a, b] = path.split("/");
  if (a === "lists" && b) return { kind: "list", id: b };
  if (a === "lists") return { kind: "lists" };
  if (a === "tags" && b) return { kind: "tag", name: decodeURIComponent(b) };
  if (a === "inbox" || a === "upcoming" || a === "logbook") return { kind: a };
  return { kind: "today" };
}

export const sameView = (a: View, b: View) => viewPath(a) === viewPath(b);

/** Manual order, then oldest first. */
export const byOrder = (a: Entry<Task>, b: Entry<Task>) => a.data.order - b.data.order || a.data.created - b.data.created;

/** Rows stay in place while their completion can still be undone. */
const shown = (t: Entry<Task>, recent: ReadonlySet<string>) => t.data.done === null || recent.has(t.id);

export type TodayView = {
  overdue: Entry<Task>[];
  due: Entry<Task>[];
  /** Finished today and no longer shown in place. */
  doneEarlier: Entry<Task>[];
  /** The day meter: how many of today's tasks there are, and how many are done. */
  total: number;
  finished: number;
};

export function today(tasks: Entry<Task>[], day: string, recent: ReadonlySet<string> = new Set()): TodayView {
  const overdue: Entry<Task>[] = [];
  const due: Entry<Task>[] = [];
  const doneEarlier: Entry<Task>[] = [];
  let total = 0;
  let finished = 0;
  for (const t of tasks) {
    const d = t.data;
    const doneToday = d.done !== null && sameDay(d.done, day);
    const forToday = d.due === day || (doneToday && (d.due === null || d.due <= day));
    if (forToday) {
      total++;
      if (d.done !== null) finished++;
    }
    if (d.done === null && d.due !== null && d.due < day) overdue.push(t);
    else if (d.due === day && shown(t, recent)) due.push(t);
    else if (doneToday && !recent.has(t.id)) doneEarlier.push(t);
  }
  overdue.sort((a, b) => (a.data.due! < b.data.due! ? -1 : a.data.due! > b.data.due! ? 1 : byOrder(a, b)));
  due.sort(byTimeThenOrder);
  doneEarlier.sort((a, b) => b.data.done! - a.data.done!);
  return { overdue, due, doneEarlier, total, finished };
}

/** Tasks with a time come first, earliest first; the rest keep their manual order. */
export function byTimeThenOrder(a: Entry<Task>, b: Entry<Task>): number {
  const ta = a.data.time;
  const tb = b.data.time;
  if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
  if (ta && !tb) return -1;
  if (!ta && tb) return 1;
  return byOrder(a, b);
}

export type ListView = { open: Entry<Task>[]; done: Entry<Task>[] };

/** A list's tasks: the open ones in manual order, and the finished ones newest first. */
export function inList(tasks: Entry<Task>[], list: string, recent: ReadonlySet<string> = new Set()): ListView {
  return split(tasks.filter((t) => t.data.list === list), recent);
}

export function withTag(tasks: Entry<Task>[], tag: string, recent: ReadonlySet<string> = new Set()): ListView {
  return split(tasks.filter((t) => t.data.tags.includes(tag)), recent);
}

function split(tasks: Entry<Task>[], recent: ReadonlySet<string>): ListView {
  const open = tasks.filter((t) => shown(t, recent)).sort(byOrder);
  const done = tasks.filter((t) => !shown(t, recent)).sort((a, b) => b.data.done! - a.data.done!);
  return { open, done };
}

export type Counts = { inbox: number; today: number; lists: Map<string, number>; tags: Map<string, number> };

/** Open tasks per place, for the sidebar. Today counts overdue too: they all need doing today. */
export function counts(tasks: Entry<Task>[], day: string): Counts {
  const c: Counts = { inbox: 0, today: 0, lists: new Map(), tags: new Map() };
  for (const { data: d } of tasks) {
    if (d.done !== null) continue;
    if (d.list === "") c.inbox++;
    else c.lists.set(d.list, (c.lists.get(d.list) ?? 0) + 1);
    if (d.due !== null && d.due <= day) c.today++;
    for (const tag of d.tags) c.tags.set(tag, (c.tags.get(tag) ?? 0) + 1);
  }
  return c;
}

/** Every tag in use, most used first, then by name. */
export function tagNames(c: Counts): string[] {
  return [...c.tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

export const sortLists = (lists: Entry<List>[]) => [...lists].sort((a, b) => a.data.order - b.data.order || a.data.created - b.data.created);
