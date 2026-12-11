import { useEffect, useRef, useState } from "react";
import { usePhone } from "../device";
import { durationLabel, shortDate, timeLabel } from "./dates";
import { parseQuick } from "./quick";
import { parseSentence, tokenKey, type Token } from "./sentence";
import { repeatLabel } from "./when";
import { PriorityBars, Swatch } from "./pixels";
import { PATTERNS, type Entry, type List, type Priority, type Task } from "./types";

export type QuickDefaults = { list: string; due: string | null; section?: string | null };

const KIND_KEY: Record<Token["kind"], string> = { date: "D", time: "D", repeat: "R", estimate: "E", tag: "T", list: "M", priority: "P" };

/**
 * New task (C). A dialog on wider screens, a bottom sheet on phones.
 * Enter adds and closes, Ctrl/Cmd+Enter adds and stays open for the next one, Esc closes.
 * `#tag` in the title becomes a tag; Tab moves to notes.
 */
export function QuickAdd({
  defaults,
  today,
  lists,
  sentence = false,
  onAdd,
  onClose,
}: {
  defaults: QuickDefaults;
  today: string;
  lists: Entry<List>[];
  /** Read dates, repeats, estimates, lists and priority out of the title as it's typed. */
  sentence?: boolean;
  onAdd: (task: Partial<Task> & { title: string }) => void;
  onClose: () => void;
}) {
  const phone = usePhone();
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [due, setDue] = useState<string | null>(defaults.due);
  const [priority, setPriority] = useState<Priority>(0);
  const [list, setList] = useState(defaults.list);
  const [picking, setPicking] = useState(false);
  const [added, setAdded] = useState(0);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const title = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLDivElement>(null);

  useEffect(() => title.current?.focus(), []);

  const s = sentence ? parseSentence(text, today, lists.map((l) => ({ id: l.id, name: l.data.name })), ignored) : null;
  const parsed = s ?? parseQuick(text);
  const toList = s?.list ?? list;
  const toDue = s?.due ?? due;
  const toPriority = s?.priority ?? priority;
  const listEntry = lists.find((l) => l.id === toList);
  const listName = listEntry ? listEntry.data.name : "Inbox";

  const submit = (keepOpen: boolean) => {
    if (!parsed.title) return;
    const section = toList === defaults.list ? (defaults.section ?? null) : null;
    onAdd({ title: parsed.title, tags: parsed.tags, notes: notes.trim(), list: toList, due: toDue, priority: toPriority, section, ...(s ? { time: s.time, repeat: s.repeat, estimate: s.estimate } : {}) });
    if (!keepOpen) return onClose();
    setText("");
    setIgnored(new Set());
    setNotes("");
    setShowNotes(false);
    setAdded((n) => n + 1);
    title.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (picking) setPicking(false);
      else onClose();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && (e.target as HTMLElement).tagName !== "TEXTAREA") {
      e.preventDefault();
      submit(e.ctrlKey || e.metaKey);
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit(true);
      return;
    }
    // Alt+letter works the chips without leaving the title.
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.code;
      if (k === "KeyD") (e.preventDefault(), setDue((d) => (d ? null : today)));
      if (k === "KeyP") (e.preventDefault(), setPriority((p) => ((p + 1) % 4) as Priority));
      if (k === "KeyM") (e.preventDefault(), setPicking((v) => !v));
    }
  };

  const body = (
    <>
      <div className="flex items-center gap-2.5 border-b border-hair px-[18px] py-3">
        <span className="font-mono text-[12px] text-muted">New task{added ? ` · ${added} added` : ""}</span>
        <span className="ml-auto font-mono text-[12px] text-muted">in</span>
        <button type="button" onClick={() => setPicking((v) => !v)} aria-expanded={picking} className="flex items-center gap-1.5 font-mono text-[12px] underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
          {listEntry ? <Swatch pattern={PATTERNS[listEntry.data.pattern % PATTERNS.length]} size={10} /> : null}
          {listName}
        </button>
      </div>
      {picking ? (
        <ul role="listbox" aria-label="Move to list" className="max-h-[260px] overflow-y-auto py-1">
          {[{ id: "", name: "Inbox", pattern: -1 }, ...lists.map((l) => ({ id: l.id, name: l.data.name, pattern: l.data.pattern }))].map((l) => (
            <li key={l.id || "inbox"}>
              <button
                type="button"
                role="option"
                aria-selected={l.id === toList}
                onClick={() => {
                  setList(l.id);
                  setPicking(false);
                  title.current?.focus();
                }}
                className={`flex w-full items-center gap-2.5 px-[18px] py-2.5 text-left text-[14px] hover:bg-paper ${l.id === toList ? "font-semibold" : ""}`}
              >
                {l.pattern >= 0 ? <Swatch pattern={PATTERNS[l.pattern % PATTERNS.length]} /> : <span className="w-[14px]" />}
                {l.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <div className="px-[18px] pb-2 pt-5">
            <div className="relative">
              {s && (
                <div ref={mirror} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre text-[20px] font-semibold tracking-[-0.01em]">
                  {highlight(text, s.tokens)}
                </div>
              )}
              <input
                ref={title}
                aria-label={s ? "Task, typed as a sentence" : "Task title"}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onScroll={(e) => mirror.current && (mirror.current.scrollLeft = e.currentTarget.scrollLeft)}
                onSelect={(e) => mirror.current && (mirror.current.scrollLeft = e.currentTarget.scrollLeft)}
                onKeyDown={(e) => {
                  if (e.key === "Tab" && !e.shiftKey) {
                    e.preventDefault();
                    setShowNotes(true);
                  }
                  // Backspace right after a highlight turns it back into plain words.
                  const el = e.currentTarget;
                  if (s && e.key === "Backspace" && el.selectionStart === el.selectionEnd) {
                    const hit = s.tokens.find((t) => t.end === el.selectionStart);
                    if (hit) {
                      e.preventDefault();
                      setIgnored((prev) => new Set(prev).add(tokenKey(hit)));
                    }
                  }
                }}
                placeholder={s ? "Water the plants every sat 8am 10m #home" : "What needs doing?"}
                enterKeyHint="done"
                spellCheck={!s}
                className={`relative w-full bg-transparent text-[20px] font-semibold tracking-[-0.01em] outline-none placeholder:font-normal placeholder:text-muted/70 ${s ? "text-transparent caret-ink selection:bg-ink/20" : ""}`}
              />
            </div>
            {showNotes ? (
              <textarea
                autoFocus
                aria-label="Notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder="Notes"
                className="mt-3 w-full resize-none border-l-2 border-hair bg-transparent pl-3 text-[14px] leading-[1.5] outline-none focus:border-ink"
              />
            ) : s ? (
              <SavedAs s={s} today={today} listName={listName} phone={phone} />
            ) : (
              <p className="mt-2.5 font-mono text-[13px] text-muted">
                {parsed.tags.length ? parsed.tags.map((t) => `#${t}`).join(" ") : phone ? "Type # to add a tag" : "Type # to add a tag, Tab for notes"}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 px-[18px] pb-[18px] pt-3.5">
            <button type="button" className="chip" aria-pressed={toDue === today} disabled={!!s?.due} onClick={() => setDue((d) => (d === today ? null : today))}>
              Today <span className="kbd">Alt D</span>
            </button>
            <button type="button" className="chip" aria-pressed={toPriority > 0} disabled={s?.priority != null} onClick={() => setPriority((p) => ((p + 1) % 4) as Priority)} aria-label={`Priority ${toPriority || "none"}, change`}>
              {toPriority > 0 ? <PriorityBars level={toPriority} /> : null}
              Priority <span className="kbd">Alt P</span>
            </button>
            <button type="button" className="chip" aria-pressed={toList !== defaults.list} disabled={s?.list != null} onClick={() => setPicking(true)}>
              Move to list <span className="kbd">Alt M</span>
            </button>
          </div>
        </>
      )}
    </>
  );

  if (phone) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col justify-end" onKeyDown={onKey}>
        <button type="button" aria-label="Close" className="scrim absolute inset-0" onClick={onClose} />
        <div role="dialog" aria-modal aria-label="New task" className="sheet enter relative [--enter-y:12px]">
          <div aria-hidden className="mx-auto mb-1 mt-2.5 h-1 w-9 bg-ink" />
          {body}
          <div className="flex gap-2 border-t border-hair px-4 py-3">
            <button type="button" className="nbtn h-12 flex-1 justify-center" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="nbtn solid h-12 flex-1 justify-center" disabled={!parsed.title} onClick={() => submit(false)}>
              Add task
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center px-8 pt-[12vh]" onKeyDown={onKey}>
      <button type="button" aria-label="Close" tabIndex={-1} className="scrim absolute inset-0 cursor-default" onClick={onClose} />
      <div role="dialog" aria-modal aria-label="New task" className="enter relative w-full max-w-[560px] [filter:drop-shadow(4px_4px_0_var(--color-ink))]">
        <div className="dialog-notch border border-ink bg-card">
          {body}
          <div className="flex flex-wrap items-center gap-2.5 border-t border-hair bg-paper px-[18px] py-3">
            <span className="flex items-center gap-1.5 font-mono text-[12px] text-muted">
              <span className="kbd">Ctrl</span>
              <span className="kbd">Enter</span> add and keep open
            </span>
            <span className="ml-auto flex gap-2">
              <button type="button" className="nbtn" onClick={onClose}>
                Cancel <span className="kbd">Esc</span>
              </button>
              <button type="button" className="nbtn solid" disabled={!parsed.title} onClick={() => submit(false)}>
                Add task <span className="kbd">Enter</span>
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The typed text with what was understood marked, drawn under the (transparent) input. */
function highlight(text: string, tokens: Token[]) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const t of tokens) {
    if (t.start > at) out.push(text.slice(at, t.start));
    out.push(
      <mark key={t.start} className="bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] text-ink shadow-[inset_0_-2px_0_var(--color-ink)]">
        {text.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  }
  out.push(text.slice(at) || "\u200b");
  return out;
}

/** Under the sentence: what the task will be saved as, piece by piece. */
function SavedAs({ s, today, listName, phone }: { s: NonNullable<ReturnType<typeof parseSentence>>; today: string; listName: string; phone: boolean }) {
  const rows: [string, string][] = [];
  for (const t of s.tokens) {
    if (t.kind === "date" && s.due) rows.push([s.due === today ? "Today" : shortDate(s.due), KIND_KEY.date]);
    if (t.kind === "repeat" && s.repeat) rows.push([repeatLabel(s.repeat, s.due), KIND_KEY.repeat]);
    if (t.kind === "time" && s.time) rows.push([timeLabel(s.time), KIND_KEY.time]);
    if (t.kind === "estimate" && s.estimate) rows.push([durationLabel(s.estimate), KIND_KEY.estimate]);
    if (t.kind === "tag") rows.push([t.text.replace(/[,.;]+$/, "").toLowerCase(), KIND_KEY.tag]);
    if (t.kind === "list") rows.push([listName, KIND_KEY.list]);
    if (t.kind === "priority" && s.priority) rows.push([`Priority ${s.priority}`, KIND_KEY.priority]);
  }
  if (!rows.length) {
    return <p className="mt-2.5 font-mono text-[12.5px] text-muted">{phone ? "Dates, 30m, #tag, /list and !1 are read as you type." : "Read as you type, on this device: tomorrow, every mon, 9am, 30m, #tag, /list, !1. Tab for notes."}</p>;
  }
  return (
    <div className="mt-3 border border-hair bg-paper px-3 py-2.5">
      <p className="mb-1.5 font-mono text-[11.5px] text-muted">It will be saved as</p>
      <ul className="flex flex-wrap gap-1.5">
        {rows.map(([label, key], i) => (
          <li key={i} className="chip h-7 text-[12.5px]">
            {label}
            {!phone && <span className="kbd">{key}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 truncate font-mono text-[12px]">
        <span className="text-muted">Title: </span>
        {s.title || "…"}
      </p>
      {!phone && <p className="mt-1 font-mono text-[11.5px] text-muted">Backspace on a highlight turns it back into words.</p>}
    </div>
  );
}
