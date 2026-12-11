// The task model's pure parts, run with Node's test runner: `pnpm --filter @prefill/tasks-web test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayKey, daysBetween, dueLabel, timeLabel } from "./dates.ts";
import { parseQuick, cleanTag } from "./quick.ts";
import { counts, inList, logbook, today, upcoming, viewFromPath, viewPath } from "./views.ts";
import { newTask, normalize, type Entry, type Task } from "./types.ts";

const DAY = "2026-12-11"; // a Friday
let n = 0;
const task = (fields: Partial<Task>): Entry<Task> => ({ id: `t${++n}`, version: 1, data: newTask({ title: `task ${n}`, ...fields, order: n }) });
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();

test("days", () => {
  assert.equal(addDays(DAY, 1), "2026-12-12");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(daysBetween(DAY, "2026-12-18"), 7);
  assert.equal(dayKey(new Date(2026, 0, 5)), "2026-01-05");
});

test("due labels read like the design", () => {
  assert.equal(dueLabel(DAY, DAY), "Today");
  assert.equal(dueLabel("2026-12-12", DAY), "Tomorrow");
  assert.equal(dueLabel("2026-12-09", DAY), "Wed");
  assert.equal(dueLabel("2026-12-15", DAY), "Tue");
  assert.equal(dueLabel("2026-12-30", DAY), "Dec 30");
  assert.equal(dueLabel("2027-01-04", DAY), "Jan 4 2027");
});

test("times", () => {
  assert.equal(timeLabel("18:00", false), "6 PM");
  assert.equal(timeLabel("11:30", false), "11:30 AM");
  assert.equal(timeLabel("00:15", false), "12:15 AM");
  assert.equal(timeLabel("09:05", true), "09:05");
});

test("quick add pulls out tags", () => {
  assert.deepEqual(parseQuick("Ship the reminders worker #backend"), { title: "Ship the reminders worker", tags: ["backend"] });
  assert.deepEqual(parseQuick("#errand Pay the #Errand bill #deep-work"), { title: "Pay the bill", tags: ["errand", "deep-work"] });
  assert.deepEqual(parseQuick("Fix issue #"), { title: "Fix issue #", tags: [] });
  assert.equal(parseQuick("C# notes").title, "C# notes");
  assert.equal(cleanTag(" #Deep Work! "), "deep-work");
});

test("today: overdue, due today, done earlier and the meter", () => {
  const late = task({ due: "2026-12-09" });
  const due = task({ due: DAY });
  const timed = task({ due: DAY, time: "09:00" });
  const doneNow = task({ due: DAY, done: at(DAY) });
  const doneEarlier = task({ due: DAY, done: at(DAY, 8) });
  const doneUndated = task({ done: at(DAY) });
  const doneYesterday = task({ due: "2026-12-10", done: at("2026-12-10") });
  const tomorrow = task({ due: "2026-12-12" });
  const v = today([late, due, timed, doneNow, doneEarlier, doneUndated, doneYesterday, tomorrow], DAY, new Set([doneNow.id]));
  assert.deepEqual(v.overdue.map((t) => t.id), [late.id]);
  assert.deepEqual(v.due.map((t) => t.id), [timed.id, due.id, doneNow.id]);
  assert.deepEqual(v.doneEarlier.map((t) => t.id).sort(), [doneEarlier.id, doneUndated.id].sort());
  // Due today (4) plus the undated task finished today; the overdue one is still open.
  assert.equal(v.total, 5);
  assert.equal(v.finished, 3);
});

test("lists keep manual order and put finished tasks apart", () => {
  const a = task({ list: "L" });
  const b = task({ list: "L", done: at(DAY) });
  const c = task({ list: "L" });
  const other = task({ list: "M" });
  const v = inList([c, a, b, other], "L");
  assert.deepEqual(v.open.map((t) => t.id), [a.id, c.id]);
  assert.deepEqual(v.done.map((t) => t.id), [b.id]);
});

test("sidebar counts", () => {
  const c = counts([task({}), task({ list: "L", tags: ["x"] }), task({ list: "L", due: "2026-12-01" }), task({ done: 1 })], DAY);
  assert.equal(c.inbox, 1);
  assert.equal(c.lists.get("L"), 2);
  assert.equal(c.today, 1);
  assert.equal(c.tags.get("x"), 1);
});

test("paths round-trip", () => {
  for (const v of [{ kind: "today" }, { kind: "inbox" }, { kind: "list", id: "abc" }, { kind: "tag", name: "deep work" }] as const) {
    assert.deepEqual(viewFromPath(viewPath(v)), v);
  }
  assert.deepEqual(viewFromPath("/"), { kind: "today" });
});

test("records from other versions are filled in, junk is dropped", () => {
  const t = normalize({ type: "task", title: "x", priority: 7, future: true }) as Task & { future: boolean };
  assert.equal(t.priority, 0);
  assert.deepEqual(t.tags, []);
  assert.equal(t.future, true);
  assert.equal(normalize({ type: "task" }), null);
  assert.equal(normalize("nope"), null);
});

test("upcoming: the next two weeks by day, and how full each is", () => {
  const a = task({ due: "2026-12-12", time: "10:00" });
  const b = task({ due: "2026-12-12" });
  const c = task({ due: "2026-12-14" });
  const d = task({ due: "2026-12-14" });
  const e = task({ due: "2026-12-14" });
  const far = task({ due: "2027-02-01" });
  const doneTomorrow = task({ due: "2026-12-12", done: at(DAY) });
  const v = upcoming([a, b, c, d, e, far, doneTomorrow, task({ due: DAY })], DAY);
  assert.equal(v.load.length, 14);
  assert.equal(v.load[0].count, 2);
  assert.equal(v.total, 5);
  assert.equal(v.busiest, "2026-12-14");
  assert.equal(v.later, 1);
  assert.deepEqual(v.groups.map((g) => g.day), ["2026-12-12", "2026-12-14"]);
  assert.deepEqual(v.groups[0].tasks.map((t) => t.id), [a.id, b.id]);
});

test("logbook: days in a row, this week and the year", () => {
  const ts = [task({ done: at(DAY) }), task({ done: at("2026-12-10") }), task({ done: at("2026-12-09"), list: "L" }), task({ done: at("2026-12-07") }), task({ done: at("2025-12-31") })];
  const v = logbook(ts, DAY);
  assert.equal(v.streak, 3);
  assert.equal(v.thisWeek, 4); // Monday 7 Dec to Friday 11 Dec
  assert.equal(v.doneThisYear, 4);
  assert.equal(v.groups[0].day, DAY);
  assert.deepEqual(logbook(ts, DAY, "L").groups.map((g) => g.day), ["2026-12-09"]);
  // Nothing yet today: the streak still counts up to yesterday.
  assert.equal(logbook(ts.slice(1), DAY).streak, 2);
});
