import { useMemo, useState } from "react";
import { addDays, parseDay, shortDate, startOfWeek, timeLabel } from "./dates";
import { Tick } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import type { Entry, List, Task } from "./types";
import type { LogbookView, UpcomingView } from "./views";
import { Heading } from "./ListScreens";

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 0 none, 1 for one or two, 2 for three or four, 3 for five or more. */
export const level = (n: number) => (n === 0 ? 0 : n <= 2 ? 1 : n <= 4 ? 2 : 3);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Legend({ labels }: { labels: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted">
      {labels.map((l, i) => (
        <span key={l} className="flex items-center gap-1.5">
          <span className={`lv-${i} size-2.5`} />
          {l}
        </span>
      ))}
    </div>
  );
}

function DayTitle({ title, sub }: { title: string; sub: string }) {
  return (
    <h2 className="mb-2 flex items-baseline gap-2.5 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5">
      {title}
      <span className="font-mono font-normal text-muted">{sub}</span>
    </h2>
  );
}

function dayTitle(key: string, today: string): string {
  if (key === today) return "Today";
  if (key === addDays(today, 1)) return "Tomorrow";
  if (key === addDays(today, -1)) return "Yesterday";
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][parseDay(key).getDay()];
}

export function UpcomingScreen({ v, ctx, day, onCalendar }: { v: UpcomingView; ctx: RowContext; day: string; onCalendar?: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (key: string) => {
    setPicked(key);
    document.getElementById(`day-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const sub =
    v.total === 0
      ? "Nothing dated in the next two weeks."
      : `${plural(v.total, "task")} over the next two weeks${v.busiest ? ` · ${shortDate(v.busiest).split(" ").slice(0, 2).join(" ")} is your busiest day` : ""}`;
  return (
    <>
      <Heading
        title="Upcoming"
        sub={sub}
        right={
          onCalendar && (
            <button type="button" onClick={onCalendar} className="nbtn">
              Calendar
            </button>
          )
        }
      />
      <section aria-label="Load by day" className="max-md:px-4">
        <div className="grid grid-cols-[repeat(14,minmax(2.25rem,1fr))] gap-1.5 overflow-x-auto pb-1">
          {v.load.map((d) => {
            const date = parseDay(d.day);
            return (
              <button
                key={d.day}
                type="button"
                onClick={() => pick(d.day)}
                aria-pressed={picked === d.day}
                aria-label={`${shortDate(d.day)}: ${plural(d.count, "task")}`}
                className="flex flex-col items-center gap-1.5 border border-transparent py-1.5 aria-pressed:border-ink aria-pressed:bg-card"
              >
                <span className="font-mono text-[11px] text-muted">{WEEKDAY[date.getDay()]}</span>
                <span className={`lv-${level(d.count)} h-7 w-full max-w-8`} />
                <span className="font-mono text-[12px] font-medium">{date.getDate()}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3">
          <Legend labels={["none", "1–2", "3–4", "5+"]} />
        </div>
      </section>
      {v.groups.map((g) => {
        const open = g.tasks.filter((t) => t.data.done === null).length;
        return (
          <section key={g.day} id={`day-${g.day}`} className="scroll-mt-4">
            <DayTitle title={dayTitle(g.day, day)} sub={`${shortDate(g.day)} · ${plural(open, "task")}`} />
            <div className="task-card">
              {g.tasks.map((t) => (
                <TaskRow key={t.id} task={t} ctx={{ ...ctx, hideDue: true }} />
              ))}
            </div>
          </section>
        );
      })}
      {v.later > 0 && <p className="font-mono text-[12px] text-muted max-md:px-4">{`Later: ${v.later} more with a date after the next two weeks.`}</p>}
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1 border border-ink bg-card px-4 py-3">
      <span className="font-mono text-[12px] text-muted">{label}</span>
      <span className="text-[28px] font-bold tracking-[-0.02em] max-md:text-[22px]">{value}</span>
    </div>
  );
}

/** A year, one square a day, the first day of the week at the top. */
function YearGrid({ year, days }: { year: string; days: Map<string, number> }) {
  const weeks = useMemo(() => {
    const first = `${year}-01-01`;
    const start = startOfWeek(first);
    const out: { key: string; n: number; out: boolean }[][] = [];
    for (let w = 0; addDays(start, w * 7) <= `${year}-12-31`; w++) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const key = addDays(start, w * 7 + d);
        col.push({ key, n: days.get(key) ?? 0, out: !key.startsWith(year) });
      }
      out.push(col);
    }
    return out;
  }, [year, days]);
  return (
    <section aria-labelledby="year-h" className="border border-ink bg-card px-5 py-4 max-md:mx-4">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="year-h" className="text-[15px] font-semibold">{`${year}, one square a day`}</h2>
        <div className="flex items-center gap-1.5 font-mono text-[11.5px] text-muted">
          less
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`lv-${i} size-2.5`} />
          ))}
          more
        </div>
      </div>
      <div className="overflow-x-auto">
        <div className="grid w-[689px] grid-cols-12 pb-1.5 font-mono text-[11px] text-muted">
          {MONTHS.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
        <div role="img" aria-label={`Finished tasks per day in ${year}`} className="flex gap-[3px]">
          {weeks.map((w, i) => (
            <div key={i} className="flex flex-col gap-[3px]">
              {w.map((c) => (
                <span key={c.key} title={c.out ? undefined : `${shortDate(c.key)}: ${c.n}`} className={`size-2.5 ${c.out ? "lv-out" : `lv-${level(c.n)}`}`} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function LogRow({ task, list, onReopen }: { task: Entry<Task>; list: string | null; onReopen: () => void }) {
  const t = task.data;
  const done = new Date(t.done!);
  const at = timeLabel(`${done.getHours()}:${done.getMinutes()}`);
  return (
    <div className="task-row" data-done>
      <span className="grid size-[18px] flex-none place-items-center bg-ink text-paper">
        <Tick />
      </span>
      <span className="min-w-0 flex-1 py-2 text-[14.5px] md:py-0">
        <span className="struck">{t.title || "Untitled"}</span>
      </span>
      <span className="flex flex-none items-center gap-3 font-mono text-[12px] text-muted">
        {list && <span className="max-md:hidden">{list}</span>}
        <span>{at}</span>
        <button type="button" onClick={onReopen} className="text-ink underline underline-offset-4">
          Reopen
        </button>
      </span>
    </div>
  );
}

export function LogbookScreen({
  v,
  day,
  lists,
  list,
  setList,
  listName,
  onReopen,
}: {
  v: LogbookView;
  day: string;
  lists: Entry<List>[];
  list: string | null;
  setList: (id: string | null) => void;
  listName: (id: string) => string | null;
  onReopen: (id: string) => void;
}) {
  return (
    <>
      <Heading
        title="Logbook"
        sub="Everything you finished, newest first."
        right={
          <label className="flex items-center gap-2 font-mono text-[12px] text-muted">
            List
            <select
              value={list ?? "*"}
              onChange={(e) => setList(e.target.value === "*" ? null : e.target.value)}
              className="h-8 border border-ink bg-card px-2 font-mono text-[12px] text-ink"
            >
              <option value="*">All lists</option>
              <option value="">Inbox</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.data.name || "Untitled list"}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <div className="grid grid-cols-3 gap-5 max-md:gap-2 max-md:px-4">
        <Stat label={`Done in ${day.slice(0, 4)}`} value={v.doneThisYear} />
        <Stat label="Days in a row" value={v.streak} />
        <Stat label="This week" value={v.thisWeek} />
      </div>
      <YearGrid year={day.slice(0, 4)} days={v.year} />
      {v.groups.length === 0 && <p className="text-[14px] text-muted max-md:px-4">Nothing finished yet{list !== null ? " in this list" : ""}.</p>}
      {v.groups.map((g) => (
        <section key={g.day}>
          <DayTitle title={g.day === day || g.day === addDays(day, -1) ? dayTitle(g.day, day) : shortDate(g.day)} sub={`${shortDate(g.day)} · ${g.tasks.length}`} />
          <div className="task-card">
            {g.tasks.map((t) => (
              <LogRow key={t.id} task={t} list={list === null ? listName(t.data.list) : null} onReopen={() => onReopen(t.id)} />
            ))}
          </div>
        </section>
      ))}
      {v.more && <p className="font-mono text-[12px] text-muted max-md:px-4">Showing the last 30 days with something finished.</p>}
    </>
  );
}
