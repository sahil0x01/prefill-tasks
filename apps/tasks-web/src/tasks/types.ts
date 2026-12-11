/** What lives inside each encrypted record. The server sees none of it. */

export type Priority = 0 | 1 | 2 | 3;

export type Subtask = { id: string; title: string; done: boolean };

/** Every `every` days, weeks, months or years; `weekdays` skips Saturday and Sunday. */
export type Repeat = { every: number; unit: "day" | "week" | "month" | "year"; weekdays?: boolean };

export type Task = {
  type: "task";
  title: string;
  notes: string;
  /** The list's record id, or "" for the Inbox. */
  list: string;
  /** A local calendar day, "2026-12-11", or null for no date. */
  due: string | null;
  /** "18:00" on the due day, or null. */
  time: string | null;
  priority: Priority;
  /** Finishing it makes the next one, this far from its due day. */
  repeat: Repeat | null;
  /** Minutes before the due time to remind; 0 is at the time. Null for none. */
  remind: number | null;
  tags: string[];
  subtasks: Subtask[];
  /** When it was completed (ms), or null while open. */
  done: number | null;
  /** Manual order within its list; smaller comes first. */
  order: number;
  created: number;
  updated: number;
};

export type List = {
  type: "list";
  name: string;
  /** Which of the pixel swatches marks it in the sidebar. */
  pattern: number;
  order: number;
  created: number;
};

export type Content = Task | List;

export type Entry<T extends Content = Content> = { id: string; version: number; data: T };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Fill in anything an older or newer version of the app left out, so views never meet undefined. */
export function normalize(v: unknown): Content | null {
  if (!isObject(v)) return null;
  if (v.type === "list" && typeof v.name === "string") {
    return {
      type: "list",
      name: v.name,
      pattern: typeof v.pattern === "number" ? v.pattern : 0,
      order: typeof v.order === "number" ? v.order : 0,
      created: typeof v.created === "number" ? v.created : 0,
      ...v,
    } as List;
  }
  if (v.type === "task" && typeof v.title === "string") {
    const p = v.priority;
    return {
      notes: "",
      list: "",
      due: null,
      time: null,
      repeat: null,
      remind: null,
      tags: [],
      subtasks: [],
      done: null,
      order: 0,
      created: 0,
      updated: 0,
      ...v,
      priority: p === 1 || p === 2 || p === 3 ? p : 0,
    } as unknown as Task;
  }
  return null;
}

export const isTask = (e: Entry): e is Entry<Task> => e.data.type === "task";
export const isList = (e: Entry): e is Entry<List> => e.data.type === "list";

export function newTask(fields: Partial<Task> & { title: string }): Task {
  const now = Date.now();
  return { type: "task", notes: "", list: "", due: null, time: null, priority: 0, repeat: null, remind: null, tags: [], subtasks: [], done: null, order: now, created: now, updated: now, ...fields };
}

/** The sidebar's swatches, in the order new lists take them. */
export const PATTERNS = [
  "conic-gradient(var(--color-ink) 25%,transparent 0 50%,var(--color-ink) 0 75%,transparent 0) 0 0/4px 4px",
  "radial-gradient(var(--color-ink) 1px,transparent 1.3px) 0 0/4px 4px",
  "repeating-linear-gradient(45deg,var(--color-ink) 0 1.5px,transparent 1.5px 4px)",
  "repeating-linear-gradient(0deg,var(--color-ink) 0 1.5px,transparent 1.5px 4px)",
  "conic-gradient(var(--color-ink) 25%,transparent 0 50%,var(--color-ink) 0 75%,transparent 0) 0 0/8px 8px",
  "radial-gradient(var(--color-ink) .7px,transparent .9px) 0 0/3px 3px",
  "linear-gradient(var(--color-ink) 1px,transparent 1px) 0 0/4px 4px,linear-gradient(90deg,var(--color-ink) 1px,transparent 1px) 0 0/4px 4px",
];
