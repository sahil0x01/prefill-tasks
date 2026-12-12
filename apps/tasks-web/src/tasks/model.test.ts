// The task model's pure parts, run with Node's test runner: `pnpm --filter @prefill/tasks-web test`.
import { diff, wanted } from "./remindPlan.ts";
import { nextDue, parseWhen, remindAt, repeatLabel } from "./when.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayKey, daysBetween, dueLabel, parseDay, timeLabel } from "./dates.ts";
import { parseQuick, cleanTag } from "./quick.ts";
import { parseEstimate, parseSentence, tokenKey } from "./sentence.ts";
import { byList, bySection, counts, inList, logbook, minutesLeft, orderBetween, retag, today, upcoming, viewFromPath, viewPath, withTag } from "./views.ts";
import { abilities, newTask, normalize, type Entry, type Task } from "./types.ts";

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

test("typed dates: days, dates and times", () => {
  // DAY is Friday 11 December 2026.
  assert.deepEqual(parseWhen("fri 6pm", DAY), { due: "2026-12-18", time: "18:00" });
  assert.deepEqual(parseWhen("today", DAY), { due: DAY, time: null });
  assert.deepEqual(parseWhen("tomorrow at 9:30", DAY), { due: "2026-12-12", time: "09:30" });
  assert.deepEqual(parseWhen("mon", DAY), { due: "2026-12-14", time: null });
  assert.deepEqual(parseWhen("next week", DAY), { due: "2026-12-14", time: null });
  assert.deepEqual(parseWhen("dec 18", DAY), { due: "2026-12-18", time: null });
  assert.deepEqual(parseWhen("3 jan", DAY), { due: "2027-01-03", time: null });
  assert.deepEqual(parseWhen("in 2 weeks", DAY), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("6 pm", DAY), { due: DAY, time: "18:00" });
  assert.deepEqual(parseWhen("18:00", DAY), { due: DAY, time: "18:00" });
  assert.equal(parseWhen("fri with Sam", DAY), null);
  assert.equal(parseWhen("6", DAY), null);
  assert.equal(parseWhen("feb 30", DAY), null);
});

test("repeats: the next due day", () => {
  assert.equal(nextDue(DAY, { every: 1, unit: "day" }), "2026-12-12");
  assert.equal(nextDue(DAY, { every: 1, unit: "day", weekdays: true }), "2026-12-14");
  assert.equal(nextDue(DAY, { every: 2, unit: "week" }), "2026-12-25");
  assert.equal(nextDue("2027-01-31", { every: 1, unit: "month" }), "2027-02-28");
  assert.equal(nextDue("2028-02-29", { every: 1, unit: "year" }), "2029-02-28");
  assert.equal(repeatLabel({ every: 1, unit: "week" }, "2026-12-13"), "Weekly on Sunday");
});

test("reminders: only open, saved tasks with a time ahead go to the server", () => {
  const now = new Date(2026, 11, 11, 8, 0).getTime();
  const a = { ...task({ due: DAY, time: "10:00", remind: 0 }), version: 1 };
  const b = { ...task({ due: DAY, remind: 30 }), version: 1 }; // no time: 9:00, minus 30 min
  const done = { ...task({ due: DAY, time: "10:00", remind: 0, done: now }), version: 1 };
  const unsaved = { ...task({ due: DAY, time: "10:00", remind: 0 }), version: 0 };
  const past = { ...task({ due: "2026-12-10", time: "10:00", remind: 0 }), version: 1 };
  const w = wanted([a, b, done, unsaved, past], now);
  assert.deepEqual([...w.keys()], [a.id, b.id]);
  assert.equal(w.get(b.id), new Date(2026, 11, 11, 8, 30).getTime());
  const d = diff(new Map([[a.id, 1], ["gone", 5]]), w);
  assert.deepEqual(d.set.map(([id]) => id), [a.id, b.id]);
  assert.deepEqual(d.clear, ["gone"]);
});

test("tags: several at once, by list, and renaming", () => {
  const a = task({ tags: ["backend", "deep-work"], list: "L1" });
  const b = task({ tags: ["backend"] });
  const c = task({ tags: ["deep-work"], list: "L2" });
  assert.deepEqual(withTag([a, b, c], ["backend", "deep-work"]).open.map((t) => t.id), [a.id]);
  assert.deepEqual(byList([a, b, c], ["L2", "L1"]).map((g) => g.list), ["", "L2", "L1"]);
  assert.deepEqual(retag([a, b, c], "backend", "deep-work"), [[a.id, ["deep-work"]], [b.id, ["deep-work"]]]);
  assert.deepEqual(retag([a], "backend", ""), [[a.id, ["deep-work"]]]);
});

test("reminder times: date-only time and quiet hours", () => {
  const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`).getTime();
  assert.equal(remindAt(DAY, null, 0), at(DAY, 9));
  assert.equal(remindAt(DAY, null, 0, { dateOnlyTime: "08:00" }), at(DAY, 8));
  assert.equal(remindAt(DAY, null, 0, { dateOnlyTime: null }), null);
  const quiet = { on: true, from: "23:00", to: "07:00" };
  assert.equal(remindAt(DAY, "23:30", 0, { quiet }), at("2026-12-12", 7));
  assert.equal(remindAt(DAY, "06:00", 0, { quiet }), at(DAY, 7));
  assert.equal(remindAt(DAY, "18:00", 0, { quiet }), at(DAY, 18));
  assert.equal(remindAt(DAY, "13:30", 30, { quiet: { on: true, from: "12:00", to: "14:00" } }), at(DAY, 14));
});

test("quick add reads a sentence", () => {
  const lists = [{ id: "l-home", name: "Home" }, { id: "l-side", name: "Side projects" }];
  const s = parseSentence("Water the balcony plants every sat 8am 10m #errand /home", DAY, lists);
  assert.equal(s.title, "Water the balcony plants");
  assert.deepEqual(s.repeat, { every: 1, unit: "week" });
  assert.equal(parseDay(s.due!).getDay(), 6);
  assert.equal(s.time, "08:00");
  assert.equal(s.estimate, 10);
  assert.deepEqual(s.tags, ["errand"]);
  assert.equal(s.list, "l-home");
  assert.deepEqual(s.tokens.map((t) => t.kind), ["repeat", "time", "estimate", "tag", "list"]);

  const t = parseSentence("Call Tom tomorrow at 3pm !2 1h30m /side projects", DAY, lists);
  assert.equal(t.title, "Call Tom");
  assert.equal(t.due, addDays(DAY, 1));
  assert.equal(t.time, "15:00");
  assert.equal(t.priority, 2);
  assert.equal(t.estimate, 90);
  assert.equal(t.list, "l-side");

  const plain = parseSentence("Buy 12 eggs and a sat nav", DAY, lists);
  assert.equal(plain.title, "Buy 12 eggs and a nav");
  assert.equal(plain.due, addDays(DAY, 1)); // "sat" reads as Saturday...
  const back = parseSentence("Buy 12 eggs and a sat nav", DAY, lists, new Set([tokenKey(plain.tokens[0])]));
  assert.equal(back.due, null); // ...until Backspace turns it back into a word
  assert.equal(back.tokens.length, 0);
  assert.equal(back.title, "Buy 12 eggs and a sat nav");

  assert.equal(parseSentence("Pay rent every month", DAY, lists).repeat?.unit, "month");
  assert.equal(parseSentence("Standup every weekday 9:30", DAY, lists).repeat?.weekdays, true);
  assert.equal(parseSentence("Review dec 18", DAY, lists).due, "2026-12-18");
  assert.equal(parseSentence("Check backups in 3 days", DAY, lists).due, addDays(DAY, 3));
  assert.equal(parseEstimate("1.5h"), 90);
  assert.equal(parseEstimate("h"), null);
});

test("sections, estimates and board order", () => {
  const sections = [{ id: "a", name: "Backlog" }, { id: "b", name: "Doing" }];
  const mk = (title: string, section: string | null, estimate: number | null, order: number): Entry<Task> => ({ id: title, version: 1, data: { ...newTask({ title, section, estimate }), order } });
  const tasks = [mk("x", null, 30, 1), mk("y", "b", 90, 2), mk("z", "gone", null, 3)];
  const groups = bySection(tasks, sections);
  assert.deepEqual(groups.map((g) => g.tasks.map((t) => t.id)), [["x", "z"], ["y"]]);
  assert.equal(minutesLeft(tasks), 120);
  assert.deepEqual(bySection(tasks, [])[0].tasks.length, 3);
  assert.equal(orderBetween(1, 2), 1.5);
  assert.ok(orderBetween(undefined, 5) < 5);
  assert.ok(orderBetween(5, undefined) > 5);
  assert.equal(normalize({ type: "task", title: "old" })!.type === "task" && (normalize({ type: "task", title: "old" }) as Task).estimate, null);
});

test("notes pages: snippets, where they sit, and search", async () => {
  const { snippet, wherePath, searchPages } = await import("./notePages.ts");
  assert.equal(snippet("# Policy\n\nNumber **HX-22**, see [agent](https://x.test) and [[Renewal]]"), "Policy Number HX-22, see agent and Renewal");
  assert.equal(snippet("{}", "canvas"), "Drawing");
  const books = new Map([
    ["home", { type: "notebook" as const, name: "Home", parent: null }],
    ["paper", { type: "notebook" as const, name: "Paperwork", parent: "home" }],
  ]);
  assert.equal(wherePath("paper", books), "Home · Paperwork");
  assert.equal(wherePath("gone", books), "");
  const pages = [
    { id: "a", title: "Home paperwork", where: "Home · Paperwork", snippet: "Insurance policy number", updated: 1 },
    { id: "b", title: "House insurance claim", where: "Home · Paperwork", snippet: "Claim closed", updated: 3 },
    { id: "c", title: "Groceries", where: "Personal", snippet: "milk", updated: 2 },
  ];
  assert.deepEqual(searchPages(pages, "").map((p) => p.id), ["b", "c", "a"]);
  assert.deepEqual(searchPages(pages, "insurance").map((p) => p.id), ["b", "a"]);
  assert.deepEqual(searchPages(pages, "insurance claim").map((p) => p.id), ["b"]);
  assert.deepEqual(searchPages(pages, "nothing"), []);
});

test("tasks from before links, files and places read with empty ones", () => {
  const t = normalize({ type: "task", title: "Old" }) as Task;
  assert.deepEqual([t.links, t.files, t.place], [[], [], null]);
  const n = newTask({ title: "New" });
  assert.deepEqual([n.links, n.files, n.place], [[], [], null]);
});

test("agent records keep only what the command-line app may rely on", () => {
  const a = normalize({ type: "agent", client: "Claude Desktop", lists: ["", 3, "l1"], can: { add: true, delete: "yes" }, activity: [{ at: 1, text: "read 2 tasks" }, { text: "no time" }] });
  assert.ok(a && a.type === "agent");
  assert.equal(a.name, "Claude Desktop");
  assert.equal(a.approved, false);
  assert.deepEqual(a.lists, ["", "l1"]);
  assert.deepEqual(a.can, { add: true, complete: false, edit: false, delete: false });
  assert.equal(a.activity.length, 1);
  assert.equal(abilities(a), "Read, add");
  assert.equal(abilities({ ...a, can: { add: false, complete: false, edit: false, delete: false } }), "Read only");
});
