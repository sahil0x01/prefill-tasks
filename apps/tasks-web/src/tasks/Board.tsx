import { useEffect, useRef, useState } from "react";
import { dueLabel, durationLabel } from "./dates";
import { Plus, Tick } from "./pixels";
import type { RowContext } from "./TaskRow";
import type { Entry, Section, Task } from "./types";
import { bySection, minutesLeft } from "./views";

type Drag = { id: string; x: number; y: number; dx: number; dy: number; w: number; over: { section: string | null; index: number } | null };

/**
 * A list as a board: its sections are the columns, so switching between list and board keeps the
 * order. Drag a card to move it (on touch, press and hold first), or set its section in details.
 */
export function Board({
  open,
  doneThisWeek,
  sections,
  ctx,
  onMove,
  onAdd,
  onSections,
}: {
  open: Entry<Task>[];
  doneThisWeek: Entry<Task>[];
  sections: Section[];
  ctx: RowContext;
  /** Puts a task in a section, before the task at `index` among that column's others. */
  onMove: (id: string, section: string | null, index: number) => void;
  onAdd: (section: string | null) => void;
  onSections: (next: Section[]) => void;
}) {
  const columns = bySection(open, sections);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const press = useRef<{ id: string; x: number; y: number; el: HTMLElement; touch: boolean; timer?: ReturnType<typeof setTimeout>; pointer: number } | null>(null);
  const moved = useRef(false);
  const [adding, setAdding] = useState<string | null>(null);

  const colName = (id: string | null) => (id === null ? "Tasks" : (sections.find((s) => s.id === id)?.name ?? ""));

  const start = (p: NonNullable<typeof press.current>, x: number, y: number) => {
    const r = p.el.getBoundingClientRect();
    moved.current = true;
    try {
      p.el.setPointerCapture(p.pointer);
    } catch {
      /* the pointer is gone */
    }
    setDrag({ id: p.id, x, y, dx: p.x - r.left, dy: p.y - r.top, w: r.width, over: null });
  };

  const where = (x: number, y: number, id: string): Drag["over"] => {
    const col = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-col]");
    if (!col) return null;
    const cards = [...col.querySelectorAll<HTMLElement>("[data-card]")].filter((c) => c.dataset.card !== id);
    let index = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (index < 0) index = cards.length;
    return { section: col.dataset.col || null, index };
  };

  // While dragging on a touch screen, the page must not scroll under the finger.
  useEffect(() => {
    if (!drag) return;
    const stop = (e: TouchEvent) => e.preventDefault();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setDrag(null));
    document.addEventListener("touchmove", stop, { passive: false });
    addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("touchmove", stop);
      removeEventListener("keydown", esc, true);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const handlers = (id: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest("[data-nodrag]")) return;
      moved.current = false;
      const p = { id, x: e.clientX, y: e.clientY, el: e.currentTarget, touch: e.pointerType !== "mouse", pointer: e.pointerId } as NonNullable<typeof press.current>;
      if (p.touch) p.timer = setTimeout(() => (navigator.vibrate?.(10), start(p, p.x, p.y)), 350);
      press.current = p;
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p) return;
      const d = dragRef.current;
      if (d) {
        setDrag({ ...d, x: e.clientX, y: e.clientY, over: where(e.clientX, e.clientY, d.id) });
        return;
      }
      const far = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.touch && far > 8) {
        clearTimeout(p.timer);
        press.current = null; // a scroll, not a drag
      } else if (!p.touch && far > 5) start(p, e.clientX, e.clientY);
    },
    onPointerUp: () => {
      const p = press.current;
      clearTimeout(p?.timer);
      press.current = null;
      const d = dragRef.current;
      if (d?.over) onMove(d.id, d.over.section, d.over.index);
      setDrag(null);
    },
    onPointerCancel: () => {
      clearTimeout(press.current?.timer);
      press.current = null;
      setDrag(null);
    },
    onClick: () => {
      if (moved.current) return void (moved.current = false);
      ctx.onOpen(id);
    },
  });

  const dragging = drag && open.find((t) => t.id === drag.id);

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <p role="status" className="h-4 font-mono text-[12px] text-muted max-md:px-4">
        {drag?.over ? `Moving to ${colName(drag.over.section)} · Esc to cancel` : ""}
      </p>
      <div className="-mx-10 flex snap-x snap-mandatory items-start gap-4 overflow-x-auto px-10 pb-4 max-lg:-mx-6 max-lg:px-6 max-md:mx-0 max-md:gap-3 max-md:px-4">
        {columns.map(({ section, tasks }) => {
          const id = section?.id ?? null;
          const over = drag?.over && drag.over.section === id ? drag.over.index : -1;
          let n = 0;
          const left = minutesLeft(tasks);
          return (
            <section key={id ?? "all"} data-col={id ?? ""} aria-label={colName(id)} className="flex w-[280px] flex-none snap-start flex-col border border-ink bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] max-md:w-[82vw]">
              <ColumnHead
                name={colName(id)}
                count={tasks.length}
                left={left}
                editable={!!section}
                onRename={(name) => onSections(sections.map((s) => (s.id === id ? { ...s, name } : s)))}
                onRemove={sections.length > 1 ? () => onSections(sections.filter((s) => s.id !== id)) : undefined}
              />
              <ul className="flex min-h-[60px] flex-col gap-2 p-2">
                {tasks.map((t) => {
                  // The card being dragged keeps its place (it holds the pointer) but fades.
                  const mine = t.id === drag?.id;
                  const here = !mine && over === n++;
                  return (
                    <li key={t.id} className={mine ? "opacity-30" : ""}>
                      {here && <DropHere />}
                      <Card task={t} ctx={ctx} {...handlers(t.id)} />
                    </li>
                  );
                })}
                {over >= 0 && over === tasks.filter((t) => t.id !== drag?.id).length && <DropHere />}
              </ul>
              <button type="button" onClick={() => onAdd(id)} className="flex items-center gap-2 border-t border-hair px-3 py-2.5 text-left text-[13.5px] text-muted hover:text-ink">
                <Plus /> Add a task
              </button>
            </section>
          );
        })}
        {doneThisWeek.length > 0 && (
          <section aria-label="Done this week" className="flex w-[280px] flex-none snap-start flex-col border border-dashed border-hair max-md:w-[82vw]">
            <h2 className="flex items-center gap-2 border-b border-hair px-3 py-2.5 text-[13.5px] font-semibold">
              Done this week <span className="font-mono text-[12px] font-normal text-muted">{doneThisWeek.length}</span>
            </h2>
            <ul className="flex flex-col gap-1 p-2">
              {doneThisWeek.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => ctx.onOpen(t.id)} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13.5px]">
                    <Tick />
                    <span className="struck min-w-0 flex-1 truncate">{t.data.title || "Untitled"}</span>
                    {t.data.estimate ? <span className="font-mono text-[11.5px] text-muted">{durationLabel(t.data.estimate).replace(" min", "m")}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <AddSection
          adding={adding !== null}
          setAdding={(v) => setAdding(v ? "" : null)}
          onAdd={(name) => {
            const made = { id: crypto.randomUUID(), name };
            // The first section also names where the tasks are now, so nothing moves.
            onSections(sections.length ? [...sections, made] : [{ id: crypto.randomUUID(), name: "To do" }, made]);
            setAdding(null);
          }}
        />
      </div>
      {dragging && drag && (
        <div aria-hidden className="pointer-events-none fixed z-50 rotate-[1.5deg]" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}>
          <Card task={dragging} ctx={ctx} lifted />
        </div>
      )}
      <p className="font-mono text-[12px] text-muted max-md:px-4">Sections are the board's columns and the list's headings. Drag a card, or change its section in details. Column totals add up the estimates.</p>
    </div>
  );
}

function DropHere() {
  return <div className="mb-2 flex h-10 items-center justify-center border border-dashed border-ink font-mono text-[11.5px] text-muted">Drop here</div>;
}

function Card({ task, ctx, lifted, ...rest }: { task: Entry<Task>; ctx: RowContext; lifted?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const t = task.data;
  const late = t.due !== null && t.due < ctx.today;
  const subDone = t.subtasks.filter((s) => s.done).length;
  const selected = ctx.selected === task.id;
  return (
    <div
      data-card={task.id}
      role="button"
      tabIndex={0}
      aria-label={t.title || "Untitled"}
      onKeyDown={(e) => {
        if (e.key === "Enter") ctx.onOpen(task.id);
        if (e.key === " ") (e.preventDefault(), ctx.onToggle(task.id));
      }}
      onFocus={() => ctx.onSelect(task.id)}
      className={`cursor-grab select-none border border-ink bg-card px-3 py-2.5 text-left [-webkit-touch-callout:none] ${lifted ? "shadow-[4px_4px_0_var(--color-ink)]" : "hover:shadow-[2px_2px_0_var(--color-ink)]"} ${selected ? "outline outline-2 outline-offset-1 outline-ink" : ""}`}
      {...rest}
    >
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          data-nodrag
          aria-label={`Complete ${t.title || "task"}`}
          className="cb small mt-[2px]"
          onClick={(e) => (e.stopPropagation(), ctx.onToggle(task.id))}
        />
        <span className="min-w-0 flex-1 text-[14px] leading-[1.35]">{t.title || "Untitled"}</span>
      </div>
      {(t.tags.length > 0 || t.due || t.subtasks.length > 0 || t.estimate) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-[26px] font-mono text-[11.5px] text-muted">
          {!ctx.hideTags && t.tags.map((g) => (
            <span key={g} className="tag-chip">{`#${g}`}</span>
          ))}
          {t.due && <span className={late ? "late" : ""}>{dueLabel(t.due, ctx.today)}</span>}
          {t.subtasks.length > 0 && <span>{`${subDone}/${t.subtasks.length}`}</span>}
          {t.estimate ? <span className="ml-auto">{durationLabel(t.estimate).replace(" min", "m")}</span> : null}
        </div>
      )}
    </div>
  );
}

function ColumnHead({ name, count, left, editable, onRename, onRemove }: { name: string; count: number; left: number; editable: boolean; onRename: (n: string) => void; onRemove?: () => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit !== null) {
    const save = () => {
      if (edit.trim()) onRename(edit.trim());
      setEdit(null);
    };
    return (
      <div className="flex items-center gap-2 border-b border-hair px-2 py-1.5">
        <input
          autoFocus
          aria-label="Section name"
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") save();
            if (e.key === "Escape") setEdit(null);
          }}
          className="h-8 min-w-0 flex-1 border border-ink bg-card px-2 text-[13.5px] font-semibold"
        />
        {onRemove && (
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (onRemove(), setEdit(null))} className="font-mono text-[11.5px] underline">
            Remove
          </button>
        )}
      </div>
    );
  }
  return (
    <h2 className="flex items-center gap-2 border-b border-hair px-3 py-2.5 text-[13.5px] font-semibold">
      {editable ? (
        <button type="button" title="Rename" onClick={() => setEdit(name)} className="truncate text-left hover:underline">
          {name || "Untitled section"}
        </button>
      ) : (
        <span>{name}</span>
      )}
      <span className="font-mono text-[12px] font-normal text-muted">{count}</span>
      {left > 0 && <span className="ml-auto font-mono text-[11.5px] font-normal text-muted">{`${durationLabel(left)} left`}</span>}
    </h2>
  );
}

function AddSection({ adding, setAdding, onAdd }: { adding: boolean; setAdding: (v: boolean) => void; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  if (!adding) {
    return (
      <button type="button" onClick={() => setAdding(true)} className="nbtn flex-none snap-start">
        <Plus /> Add section
      </button>
    );
  }
  return (
    <form
      className="flex w-[240px] flex-none flex-col gap-2 border border-ink bg-card p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAdd(name.trim());
        setName("");
      }}
    >
      <input autoFocus aria-label="New section" placeholder="Section name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === "Escape" && setAdding(false))} className="h-8 border border-ink bg-card px-2 text-[13.5px]" />
      <div className="flex gap-2">
        <button type="submit" className="nbtn solid h-8">
          Add
        </button>
        <button type="button" className="nbtn h-8" onClick={() => setAdding(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
