/**
 * Keeps the server's reminder times in step with the tasks: for each open task with a reminder,
 * the time to send it. Only the time leaves this device; which task, and what it says, don't.
 */
import { useEffect, useRef } from "react";
import { api } from "../api";
import { refreshPush } from "./push";
import { diff, wanted } from "./remindPlan";
import type { Entry, Task } from "./types";
import type { RemindOptions } from "./when";

export function useReminderSync(tasks: Entry<Task>[], ready: boolean, enabled: boolean, options: RemindOptions = {}) {
  const server = useRef<Map<string, number> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false);
  const latest = useRef(tasks);
  latest.current = tasks;
  const opts = useRef(options);
  opts.current = options;
  const key = JSON.stringify(options);

  useEffect(() => {
    if (!ready || !enabled) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async function sync() {
      if (busy.current) return;
      busy.current = true;
      try {
        if (!server.current) {
          server.current = new Map((await api.reminders()).map((r) => [r.record_id, r.fire_at]));
          void refreshPush();
        }
        const { set, clear } = diff(server.current, wanted(latest.current, Date.now(), opts.current));
        for (const [id, at] of set) {
          await api.setReminder(id, at);
          server.current.set(id, at);
        }
        for (const id of clear) {
          // A task deleted here took its reminder with it on the server; 404 is fine too.
          await api.setReminder(id, null).catch(() => {});
          server.current.delete(id);
        }
      } catch {
        // Offline or a hiccup: the next change, or the next minute, tries again.
        timer.current = setTimeout(sync, 60_000);
      } finally {
        busy.current = false;
      }
    }, 1500);
    return () => clearTimeout(timer.current);
  }, [tasks, ready, enabled, key]);
}
