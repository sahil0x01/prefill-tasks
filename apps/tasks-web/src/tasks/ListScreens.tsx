import { useState } from "react";
import { longDate } from "./dates";
import { Chevron, Down, Plus, Swatch } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { PATTERNS, type Entry, type List, type Task } from "./types";
import { bySection, minutesLeft, type ListView, type TodayView } from "./views";
import { durationLabel } from "./dates";
import type { Section } from "./types";

/** The day meter: one square per task for today, filled as they get done. */
export function Meter({ total, finished, small }: { total: number; finished: number; small?: boolean }) {
  if (total === 0) return null;
  const shown = Math.min(total, 30);
  const filled = Math.round((finished / total) * shown);
  const size = small ? "size-2.5" : "size-4";
  return (
    <div role="img" aria-label={`${finished} of ${total} done today`} className="flex flex-wrap justify-end gap-[3px] max-md:justify-start">
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className={`${size} border border-ink ${i < filled ? "bg-ink" : "bg-card"}`} />
      ))}
    </div>
  );
}

function Group({ title, count, action, children }: { title?: string; count?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      {title && (
        <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5 max-md:font-mono max-md:text-[12px] max-md:font-normal max-md:text-muted">
          {title}
          {count && <span className="font-mono font-normal text-muted">{count}</span>}
          {action && <span className="ml-auto">{action}</span>}
        </h2>
      )}
      <div className="task-card">{children}</div>
    </section>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="task-row w-full text-left text-[14px] text-muted hover:text-ink max-md:hidden">
      <Plus />
      {label}
      <span className="ml-auto">
        <span className="kbd text-muted">C</span>
      </span>
    </button>
  );
}

function DoneToggle({ tasks, ctx, label }: { tasks: Entry<Task>[]; ctx: RowContext; label: string }) {
  const [open, setOpen] = useState(false);
  if (!tasks.length) return null;
  return (
    <div className="max-md:px-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 font-mono text-[12px] text-muted hover:text-ink">
        {open ? <Down /> : <Chevron />}
        {label}
      </button>
      {open && (
        <div className="task-card mt-2.5 max-md:-mx-4">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

export function Heading({ title, sub, right, swatch }: { title: string; sub?: string; right?: React.ReactNode; swatch?: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6 max-md:gap-2 max-md:px-4">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2.5 text-[28px] font-semibold tracking-[-.02em] max-md:text-[26px]">
          {swatch !== undefined && <Swatch pattern={PATTERNS[swatch % PATTERNS.length]} size={18} />}
          <span className="truncate">{title}</span>
        </h1>
        {sub && <p className="mt-2 font-mono text-[13px] text-muted max-md:text-[12px]">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

function Empty({ art, title, text, action }: { art: React.ReactNode; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-14 text-center">
      {art}
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <p className="max-w-[340px] text-[14px] leading-[1.55] text-muted">{text}</p>
      {action}
    </div>
  );
}

const InboxArt = () => (
  <svg width="96" height="72" viewBox="0 0 16 12" shapeRendering="crispEdges" aria-hidden>
    <path d="M0 4h16v8H0z" fill="var(--color-ink)" />
    <path d="M1 5h14v6H1z" fill="var(--color-paper)" />
    <path d="M1 5h4v2H1zM11 5h4v2h-4zM5 7h6v1H5zM2 0h12v1H2zM2 1h1v3H2zM13 1h1v3h-1zM4 2h1v1H4zM6 2h1v1H6zM8 2h1v1H8zM10 2h1v1h-1z" fill="var(--color-ink)" />
  </svg>
);

const DoneArt = () => (
  <svg width="72" height="72" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden>
    <path d="M0 0h12v12H0z" fill="var(--color-ink)" />
    <path d="M2 6h1v1H2zM3 7h1v1H3zM4 8h1v1H4zM5 7h1v1H5zM6 6h1v1H6zM7 5h1v1H7zM8 4h1v1H8zM9 3h1v1H9z" fill="var(--color-paper)" />
  </svg>
);

const GhostArt = () => (
  <div aria-hidden className="flex w-[220px] flex-col gap-2">
    {[150, 190, 120].map((w) => (
      <div key={w} className="flex items-center gap-2.5">
        <span className="size-3.5 border-2 border-dashed border-off" />
        <span className="h-2 bg-hair" style={{ width: w }} />
      </div>
    ))}
  </div>
);

export function TodayScreen({ v, ctx, day, onAdd, onMoveAll, onUpcoming }: { v: TodayView; ctx: RowContext; day: string; onAdd: () => void; onMoveAll: () => void; onUpcoming: () => void }) {
  const open = v.due.filter((t) => t.data.done === null).length;
  const allDone = v.total > 0 && v.overdue.length === 0 && open === 0;
  return (
    <>
      <Heading
        title="Today"
        sub={`${longDate(day)} · encrypted on this device`}
        right={
          v.total > 0 ? (
            <div className="flex flex-col items-end gap-2 max-md:flex-row max-md:items-center max-md:gap-2.5">
              <Meter total={v.total} finished={v.finished} />
              <span className="font-mono text-[12px] text-muted">{`${v.finished} of ${v.total} done today`}</span>
            </div>
          ) : undefined
        }
      />
      {v.overdue.length > 0 && (
        <Group
          title="Overdue"
          count={String(v.overdue.length)}
          action={
            <button type="button" onClick={onMoveAll} className="font-mono text-[12px] font-normal text-ink underline underline-offset-4">
              Move all to today
            </button>
          }
        >
          {v.overdue.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
        </Group>
      )}
      {allDone ? (
        <Empty art={<DoneArt />} title="All done for today" text={`${v.finished === 1 ? "One task" : `${v.finished} tasks`} finished.`} action={<button type="button" onClick={onUpcoming} className="font-mono text-[13px] underline underline-offset-4">See Upcoming</button>} />
      ) : (
        <Group title="Due today" count={`${open} open`}>
          {v.due.map((t) => (
            <TaskRow key={t.id} task={t} ctx={{ ...ctx, hideDue: true }} />
          ))}
          <AddRow label="Add a task for today" onClick={onAdd} />
          {v.due.length === 0 && <p className="px-4 py-3 text-[14px] text-muted md:hidden">Nothing due today.</p>}
        </Group>
      )}
      <DoneToggle tasks={v.doneEarlier} ctx={ctx} label={`${v.doneEarlier.length} done earlier today`} />
    </>
  );
}

export function ListScreen({
  title,
  sub,
  swatch,
  v,
  ctx,
  onAdd,
  addLabel,
  empty,
  headerRight,
  sections = [],
  onAddIn,
}: {
  title: string;
  sub: string;
  swatch?: number;
  v: ListView;
  ctx: RowContext;
  onAdd: () => void;
  addLabel: string;
  empty: "inbox" | "list" | "tag";
  headerRight?: React.ReactNode;
  /** The list's sections, shown as headings. */
  sections?: Section[];
  onAddIn?: (section: string) => void;
}) {
  return (
    <>
      <Heading title={title} sub={sub} swatch={swatch} right={headerRight} />
      {v.open.length === 0 ? (
        empty === "inbox" ? (
          <Empty art={<InboxArt />} title="Inbox zero" text="Anything you add without a list lands here. Sort it into a list when you have a minute." action={<button type="button" className="nbtn" onClick={onAdd}>New task <span className="kbd">C</span></button>} />
        ) : empty === "list" ? (
          <Empty art={<GhostArt />} title="Nothing open here" text="Add the first task, or bring one in from the Inbox." action={<button type="button" className="nbtn" onClick={onAdd}>Add a task <span className="kbd">Shift</span><span className="kbd">C</span></button>} />
        ) : (
          <Empty art={<GhostArt />} title="No open tasks with this tag" text="Type #tag in a task's title to tag it." />
        )
      ) : sections.length > 0 ? (
        bySection(v.open, sections).map(({ section, tasks }) => (
          <Group key={section!.id} title={section!.name || "Untitled section"} count={`${tasks.length}${minutesLeft(tasks) ? ` · ${durationLabel(minutesLeft(tasks))} left` : ""}`}>
            {tasks.map((t) => (
              <TaskRow key={t.id} task={t} ctx={ctx} />
            ))}
            <AddRow label={`Add to ${section!.name || "this section"}`} onClick={() => (onAddIn ? onAddIn(section!.id) : onAdd())} />
          </Group>
        ))
      ) : (
        <Group>
          {v.open.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
          <AddRow label={addLabel} onClick={onAdd} />
        </Group>
      )}
      <DoneToggle tasks={v.done} ctx={ctx} label={`${v.done.length} done today`} />
    </>
  );
}

/** Phones: the Lists tab, every list with its count. */
export function ListsScreen({ lists, counts, onOpen, onAddList }: { lists: Entry<List>[]; counts: Map<string, number>; onOpen: (id: string) => void; onAddList: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <>
      <Heading title="Lists" />
      <div className="task-card">
        {lists.map((l) => (
          <button key={l.id} type="button" onClick={() => onOpen(l.id)} className="task-row w-full text-left text-[15px]">
            <Swatch pattern={PATTERNS[l.data.pattern % PATTERNS.length]} size={18} />
            <span className="min-w-0 flex-1 truncate">{l.data.name || "Untitled list"}</span>
            <span className="font-mono text-[12px] text-muted">{counts.get(l.id) ?? ""}</span>
            <Chevron />
          </button>
        ))}
        <form
          className="task-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onAddList(name.trim());
            setName("");
          }}
        >
          <Plus />
          <input aria-label="New list" value={name} onChange={(e) => setName(e.target.value)} placeholder="New list" enterKeyHint="done" className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none" />
        </form>
      </div>
    </>
  );
}
