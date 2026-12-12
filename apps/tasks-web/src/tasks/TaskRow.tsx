import { memo } from "react";
import { dueLabel, durationLabel, timeLabel } from "./dates";
import { Clock, PriorityBars, Repeat, Tick } from "./pixels";
import type { Entry, Task } from "./types";

export type RowContext = {
  today: string;
  /** The list's name, shown on rows outside their list. Null hides it. */
  listName: (id: string) => string | null;
  /** Ids completed a moment ago, still in place with Undo. */
  recent: ReadonlySet<string>;
  selected: string | null;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  /** Opens the task's details. */
  onOpen: (id: string) => void;
  onTag: (tag: string) => void;
  /** Hide the due date where the whole group shares it (Today). */
  hideDue?: boolean;
  /** Hide the list where the whole group shares it. */
  hideList?: boolean;
  /** Settings can keep tags off rows; they still show in the details. */
  hideTags?: boolean;
};

const BURST: [number, number, number][] = [
  [8, 6, 3],
  [40, 8, 3],
  [4, 34, 3],
  [42, 34, 3],
  [24, 2, 2],
  [46, 21, 2],
  [0, 20, 2],
];

export const TaskRow = memo(function TaskRow({ task, ctx }: { task: Entry<Task>; ctx: RowContext }) {
  const t = task.data;
  const done = t.done !== null;
  const justDone = done && ctx.recent.has(task.id);
  const late = !done && t.due !== null && t.due < ctx.today;
  const subDone = t.subtasks.filter((s) => s.done).length;
  const list = ctx.hideList ? null : ctx.listName(t.list);
  return (
    <div
      className="task-row"
      data-selected={ctx.selected === task.id}
      data-done={done}
      data-task={task.id}
      onPointerDown={() => ctx.onSelect(task.id)}
    >
      <button
        type="button"
        className="cb"
        aria-pressed={done}
        aria-label={(done ? "Mark not done: " : "Complete: ") + (t.title || "Untitled")}
        onClick={(e) => {
          e.stopPropagation();
          ctx.onToggle(task.id);
        }}
      >
        {done && <Tick />}
      </button>
      {justDone && (
        <span aria-hidden>
          {BURST.map(([x, y, s], i) => (
            <span key={i} className="burst" style={{ left: x, top: y, width: s, height: s }} />
          ))}
        </span>
      )}
      <span className="min-w-0 flex-1 cursor-default py-2 text-[14.5px] leading-[1.35] md:py-0 max-md:text-[15px]" onClick={() => ctx.onOpen(task.id)}>
        <span className={justDone ? "strike" : done ? "struck" : ""}>{t.title || "Untitled"}</span>
        {/* On phones the details sit under the title. */}
        <Meta task={task} ctx={ctx} list={list} late={late} subDone={subDone} justDone={justDone} className="mt-1 flex md:hidden" />
      </span>
      <Meta task={task} ctx={ctx} list={list} late={late} subDone={subDone} justDone={justDone} className="hidden md:flex" />
    </div>
  );
});

function Meta({ task, ctx, list, late, subDone, justDone, className }: { task: Entry<Task>; ctx: RowContext; list: string | null; late: boolean; subDone: number; justDone: boolean; className: string }) {
  const t = task.data;
  if (justDone) {
    return (
      <span className={`ml-auto items-center gap-3 font-mono text-[12px] ${className}`}>
        <button type="button" onClick={() => ctx.onToggle(task.id)} className="flex items-center gap-1.5 text-ink">
          Undo <span className="kbd">Z</span>
        </button>
      </span>
    );
  }
  if (t.done !== null) return null;
  const showDue = t.due !== null && (late || !ctx.hideDue);
  return (
    <span className={`items-center gap-3 whitespace-nowrap font-mono text-[12px] text-muted md:ml-auto max-md:flex-wrap max-md:gap-2 ${className}`}>
      {t.subtasks.length > 0 && <span>{`${subDone}/${t.subtasks.length}`}</span>}
      {t.estimate !== null && t.estimate > 0 && <span aria-label={`Estimate ${durationLabel(t.estimate)}`}>{durationLabel(t.estimate).replace(" min", "m")}</span>}
      {t.links.length > 0 && <span aria-label={t.links.length === 1 ? "1 linked page" : `${t.links.length} linked pages`}>{t.links.length === 1 ? "page" : `${t.links.length} pages`}</span>}
      {t.files.length > 0 && <span aria-label={t.files.length === 1 ? "1 file" : `${t.files.length} files`}>{t.files.length === 1 ? "file" : `${t.files.length} files`}</span>}
      {t.place && <span aria-label={`Reminder at ${t.place.place.name}`}>{`@ ${t.place.place.name}`}</span>}
      {!ctx.hideTags && t.tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className="tag-chip"
          onClick={(e) => {
            e.stopPropagation();
            ctx.onTag(tag);
          }}
        >
          #{tag}
        </button>
      ))}
      {t.repeat && (
        <span role="img" aria-label="Repeats" className="flex">
          <Repeat />
        </span>
      )}
      {list && <span>{list}</span>}
      {showDue && <span className={late ? "late" : ""}>{dueLabel(t.due!, ctx.today)}</span>}
      {t.time && (
        <span className="flex items-center gap-1.5 text-ink">
          <Clock />
          {timeLabel(t.time)}
        </span>
      )}
      <PriorityBars level={t.priority} />
    </span>
  );
}
