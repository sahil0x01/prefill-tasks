/** Which reminder times the server should hold, and what to send to get it there. Pure, so it is tested. */
import type { Entry, Task } from "./types.ts";
import { remindAt, type RemindOptions } from "./when.ts";

/** What the server should hold: record id to time, for open, saved tasks with a reminder ahead. */
export function wanted(tasks: Entry<Task>[], now = Date.now(), o: RemindOptions = {}): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tasks) {
    if (t.version === 0 || t.data.done !== null) continue;
    const at = remindAt(t.data.due, t.data.time, t.data.remind, o);
    if (at !== null && at > now - 60_000) out.set(t.id, at);
  }
  return out;
}

/** The changes to send: set these, clear those. */
export function diff(server: Map<string, number>, want: Map<string, number>): { set: [string, number][]; clear: string[] } {
  const set: [string, number][] = [];
  const clear: string[] = [];
  for (const [id, at] of want) if (server.get(id) !== at) set.push([id, at]);
  for (const id of server.keys()) if (!want.has(id)) clear.push(id);
  return { set, clear };
}
