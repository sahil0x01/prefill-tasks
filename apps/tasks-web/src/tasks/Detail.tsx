import { useEffect, useRef, useState } from "react";
import { cleanTag } from "./quick";
import { dueLabel, durationLabel, timeLabel } from "./dates";
import { parseEstimate } from "./sentence";
import { Back, Close, Menu, Plus, Swatch, Tick } from "./pixels";
import { PATTERNS, type Entry, type List, type Priority, type Subtask, type Task } from "./types";
import { remindLabel, repeatLabel } from "./when";
import type { PickerFocus } from "./DatePicker";
import { errorMessage } from "../api";
import { sizeLabel, viewable, type FileStore } from "./files";
import { placeLabel } from "./Extras";
import type { Attachment } from "./types";

export type DetailFocus = "title" | "list" | "tag" | "estimate" | "file" | null;

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A textarea that grows with its text. */
function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { inputRef?: React.Ref<HTMLTextAreaElement> }) {
  const { inputRef, ...rest } = props;
  const local = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = local.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [rest.value]);
  return (
    <textarea
      rows={1}
      {...rest}
      ref={(el) => {
        local.current = el;
        if (typeof inputRef === "function") inputRef(el);
        else if (inputRef) (inputRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
      }}
    />
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-row py-1 max-md:min-h-[52px] max-md:px-4">
      <span className="w-20 flex-none font-mono text-[12px] text-muted">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

const pick = "flex items-center gap-2 text-left text-[14px] underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink";

/**
 * Everything about one task: a panel beside the list on wider screens, its own page on phones.
 * Every change saves as you make it.
 */
export function Detail({
  task,
  lists,
  today,
  phone,
  focus,
  onEdit,
  onToggle,
  onDelete,
  onDuplicate,
  onTag,
  onPick,
  onClose,
  files,
  noteHref,
  onLinkNote,
  onPlace,
  onFocusDone,
}: {
  task: Entry<Task>;
  lists: Entry<List>[];
  today: string;
  phone: boolean;
  focus: DetailFocus;
  onEdit: (patch: Partial<Task>) => void;
  onToggle: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onTag: (name: string) => void;
  onPick: (focus: PickerFocus) => void;
  onClose: () => void;
  /** Where attached files are kept, or null where they can't be. */
  files: FileStore | null;
  noteHref: (id: string) => string;
  onLinkNote: () => void;
  onPlace: () => void;
  /** The focus asked for has been acted on, so the same key can ask again. */
  onFocusDone: () => void;
}) {
  const t = task.data;
  const done = t.done !== null;
  const [newTag, setNewTag] = useState("");
  const [newSub, setNewSub] = useState("");
  const [menu, setMenu] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLSelectElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const estRef = useRef<HTMLInputElement>(null);
  const [est, setEst] = useState<string | null>(null);
  const subRefs = useRef(new Map<string, HTMLInputElement>());

  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // The record is edited after each upload finishes, so later ones must build on the newest list.
  const filesNow = useRef(t.files);
  filesNow.current = t.files;

  const addFiles = async (list: FileList | File[]) => {
    if (!files) return;
    setFileError(null);
    const max = await files.limit();
    if (!max) return setFileError("File storage isn't set up on this server.");
    for (const f of Array.from(list)) {
      if (f.size === 0) continue;
      if (f.size > max) {
        setFileError(`${f.name} is larger than ${sizeLabel(max)}.`);
        continue;
      }
      const att: Attachment = { id: crypto.randomUUID(), name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, added: Date.now() };
      setUploading((u) => [...u, att.name]);
      try {
        await files.upload(att.id, f);
        onEdit({ files: [...filesNow.current, att] });
        filesNow.current = [...filesNow.current, att];
      } catch (e) {
        setFileError(`${att.name}: ${errorMessage(e)}`);
      } finally {
        setUploading((u) => {
          const i = u.indexOf(att.name);
          return i < 0 ? u : [...u.slice(0, i), ...u.slice(i + 1)];
        });
      }
    }
  };
  const openFile = async (a: Attachment) => {
    if (!files) return;
    // Opened before the download so the browser keeps it tied to the click.
    const win = viewable(a.mime) ? window.open("", "_blank") : null;
    try {
      const url = await files.url(a.id, a.mime);
      if (win) win.location.href = url;
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = a.name;
        link.click();
      }
    } catch (e) {
      win?.close();
      setFileError(`${a.name}: ${e instanceof Error ? e.message : errorMessage(e)}`);
    }
  };
  const removeFile = (a: Attachment) => {
    onEdit({ files: t.files.filter((x) => x.id !== a.id) });
    void files?.remove(a.id).catch(() => setFileError(`${a.name} is off the task but couldn't be deleted from storage yet.`));
  };

  useEffect(() => {
    if (focus === "file") {
      if (files) fileRef.current?.click();
      onFocusDone();
    }
    if (focus === "title") titleRef.current?.focus();
    if (focus === "list") listRef.current?.focus();
    if (focus === "tag") tagRef.current?.focus();
    if (focus === "estimate") estRef.current?.focus();
  }, [focus, task.id]);

  const list = lists.find((l) => l.id === t.list);
  const subs = t.subtasks;
  const setSubs = (next: Subtask[]) => onEdit({ subtasks: next });
  const addSub = () => {
    const title = newSub.trim();
    if (!title) return;
    setSubs([...subs, { id: crypto.randomUUID(), title, done: false }]);
    setNewSub("");
  };
  const addTag = () => {
    const tag = cleanTag(newTag);
    if (tag && !t.tags.includes(tag)) onEdit({ tags: [...t.tags, tag] });
    setNewTag("");
  };
  const stop = (e: React.KeyboardEvent) => {
    // Typing in a field never reaches the list's shortcuts; Esc leaves the field first.
    e.stopPropagation();
    if (e.key === "Escape") (e.currentTarget as HTMLElement).blur?.();
  };

  const due = t.due ? `${dueLabel(t.due, today)}${t.time ? `, ${timeLabel(t.time)}` : ""}` : "No date";

  return (
    <aside aria-label="Task detail" className={phone ? "flex min-h-0 flex-1 flex-col overflow-y-auto bg-paper" : "flex h-full w-[400px] flex-none flex-col overflow-y-auto border-l border-ink bg-card"}>
      <div className={`flex items-center gap-2 ${phone ? "safe-top px-2 pt-2" : "border-b border-hair px-4 py-2.5"}`}>
        {phone ? (
          <button type="button" onClick={onClose} className="flex h-11 items-center gap-1.5 px-2 text-[15px]">
            <Back /> {list ? list.data.name : "Inbox"}
          </button>
        ) : (
          <span className="flex items-center gap-2 font-mono text-[12px] text-muted">
            {list && <Swatch pattern={PATTERNS[list.data.pattern % PATTERNS.length]} size={10} />}
            {list ? list.data.name || "Untitled list" : "Inbox"}
          </span>
        )}
        <span className="relative ml-auto">
          <button type="button" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="grid size-9 place-items-center max-md:size-11">
            <Menu />
          </button>
          {menu && (
            <div role="menu" className="absolute right-0 top-full z-10 w-44 border border-ink bg-card py-1 shadow-[3px_3px_0_var(--color-ink)]" onMouseLeave={() => setMenu(false)}>
              <button type="button" role="menuitem" className="block w-full px-3 py-2 text-left text-[14px] hover:bg-paper" onClick={() => (setMenu(false), onDuplicate())}>
                Duplicate
              </button>
              <button type="button" role="menuitem" className="flex w-full items-center justify-between px-3 py-2 text-left text-[14px] hover:bg-paper" onClick={() => (setMenu(false), onDelete())}>
                Delete <span className="kbd">Del</span>
              </button>
            </div>
          )}
        </span>
        {!phone && (
          <button type="button" aria-label="Close detail" onClick={onClose} className="grid size-9 place-items-center">
            <Close />
          </button>
        )}
      </div>

      <div className="flex items-start gap-2 px-4 pb-3 pt-4 max-md:pl-2">
        <button type="button" className="cb mt-0.5" aria-pressed={done} aria-label={done ? "Mark not done" : "Complete this task"} onClick={onToggle}>
          {done && <Tick />}
        </button>
        <Grow
          inputRef={titleRef}
          aria-label="Title"
          value={t.title}
          onChange={(e) => onEdit({ title: e.target.value.replace(/\n/g, " ") })}
          onKeyDown={(e) => {
            stop(e);
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder="Untitled"
          className={`min-w-0 flex-1 resize-none bg-transparent text-[20px] font-semibold leading-[1.3] tracking-[-0.01em] outline-none max-md:text-[24px] ${done ? "text-muted line-through decoration-2" : ""}`}
        />
      </div>

      <div className="px-4 max-md:px-0">
        <Field label="List">
          <select
            ref={listRef}
            aria-label="List"
            value={t.list}
            onChange={(e) => onEdit({ list: e.target.value })}
            onKeyDown={stop}
            className="h-8 max-w-full border border-hair bg-transparent px-1.5 text-[14px] hover:border-ink focus:border-ink"
          >
            <option value="">Inbox</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.data.name || "Untitled list"}
              </option>
            ))}
          </select>
          <span className="kbd ml-auto">M</span>
        </Field>
        {list && list.data.sections.length > 0 && (
          <Field label="Section">
            <select
              aria-label="Section"
              value={t.section && list.data.sections.some((x) => x.id === t.section) ? t.section : list.data.sections[0].id}
              onChange={(e) => onEdit({ section: e.target.value })}
              onKeyDown={stop}
              className="h-8 max-w-full border border-hair bg-transparent px-1.5 text-[14px] hover:border-ink focus:border-ink"
            >
              {list.data.sections.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name || "Untitled section"}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Due">
          <button type="button" className={pick} onClick={() => onPick("date")}>
            <span className={t.due && t.due < today && !done ? "late" : ""}>{due}</span>
          </button>
          <span className="kbd ml-auto">D</span>
        </Field>
        <Field label="Repeat">
          <button type="button" className={pick} onClick={() => onPick("repeat")} disabled={!t.due}>
            {repeatLabel(t.repeat, t.due)}
          </button>
          <span className="kbd ml-auto">R</span>
        </Field>
        <Field label="Reminder">
          <button type="button" className={pick} onClick={() => onPick("remind")} disabled={!t.due}>
            {t.due ? remindLabel(t.remind, t.time) : "None"}
          </button>
          <span className="kbd ml-auto">B</span>
        </Field>
        <Field label="Place">
          <button type="button" className={pick} onClick={onPlace}>
            {t.place ? placeLabel(t.place) : "None"}
          </button>
          <span className="kbd ml-auto">O</span>
        </Field>
        <Field label="Estimate">
          <input
            ref={estRef}
            aria-label="Estimate, like 30m or 1h30m"
            value={est ?? (t.estimate ? durationLabel(t.estimate).replace(/ /g, "") : "")}
            placeholder="None, or 30m, 2h"
            onChange={(e) => setEst(e.target.value)}
            onBlur={() => {
              if (est === null) return;
              const v = est.trim() ? parseEstimate(est.trim().replace(/\s+/g, "")) : null;
              if (v !== null || !est.trim()) onEdit({ estimate: v });
              setEst(null);
            }}
            onKeyDown={(e) => {
              stop(e);
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") (setEst(null), e.currentTarget.blur());
            }}
            className="h-8 w-32 border border-hair bg-transparent px-1.5 font-mono text-[13px] hover:border-ink focus:border-ink"
          />
          <span className="kbd ml-auto">E</span>
        </Field>
        <Field label="Tags">
          {t.tags.map((g) => (
            <span key={g} className="tag-chip flex items-center gap-1">
              <button type="button" onClick={() => onTag(g)}>{`#${g}`}</button>
              <button type="button" aria-label={`Remove tag ${g}`} onClick={() => onEdit({ tags: t.tags.filter((x) => x !== g) })} className="grid size-4 place-items-center">
                <Close size={8} />
              </button>
            </span>
          ))}
          <input
            ref={tagRef}
            aria-label="Add tag"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              stop(e);
              if (e.key === "Enter" || e.key === ",") (e.preventDefault(), addTag());
              if (e.key === "Backspace" && !newTag && t.tags.length) onEdit({ tags: t.tags.slice(0, -1) });
            }}
            onBlur={addTag}
            placeholder="Add tag"
            className="h-7 w-24 min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none placeholder:text-muted"
          />
          <span className="kbd">T</span>
        </Field>
        <Field label="Priority">
          <div role="radiogroup" aria-label="Priority" className="flex border border-ink font-mono text-[12px]">
            {(["None", "!", "!!", "!!!"] as const).map((label, i) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={t.priority === i}
                onClick={() => onEdit({ priority: i as Priority })}
                className="h-7 min-w-9 border-r border-ink px-2 last:border-r-0 aria-checked:bg-ink aria-checked:text-paper max-md:h-10 max-md:min-w-12"
              >
                {label}
              </button>
            ))}
          </div>
          <span className="kbd ml-auto">0–3</span>
        </Field>
      </div>

      <section aria-labelledby="links-h" className="px-4 pt-5 max-md:px-0">
        <h2 id="links-h" className="mb-1.5 text-[13px] font-semibold max-md:px-4 max-md:font-mono max-md:font-normal max-md:text-muted">
          {t.links.length > 1 ? "Linked pages" : "Linked page"}
        </h2>
        <ul>
          {t.links.map((l) => (
            <li key={l.id} className="flex items-center gap-2.5 border-b border-row py-1.5 max-md:px-4">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px]">{l.title || "Untitled"}</span>
                <span className="block truncate font-mono text-[11.5px] text-muted">{`Notes${l.where ? ` · ${l.where}` : ""}`}</span>
              </span>
              <a href={noteHref(l.id)} target="_blank" rel="noopener" className="flex h-8 items-center border border-ink px-2.5 text-[13px] max-md:h-10">
                Open
              </a>
              <button type="button" aria-label={`Unlink ${l.title}`} onClick={() => onEdit({ links: t.links.filter((x) => x.id !== l.id) })} className="grid size-7 place-items-center text-muted hover:text-ink">
                <Close size={8} />
              </button>
            </li>
          ))}
          <li className="max-md:px-4">
            <button type="button" onClick={onLinkNote} className="flex h-9 w-full items-center gap-2.5 text-left text-[14px] text-muted hover:text-ink max-md:h-11">
              <span className="grid w-[18px] place-items-center">
                <Plus />
              </span>
              <span className="flex-1">{t.links.length ? "Link another page" : "Link a Notes page"}</span>
              <span className="kbd">N</span>
            </button>
          </li>
        </ul>
      </section>

      <section
        aria-labelledby="files-h"
        className="px-4 pt-5 max-md:px-0"
        onDragOver={(e) => {
          if (!files || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!files) return;
          e.preventDefault();
          setDragOver(false);
          void addFiles(e.dataTransfer.files);
        }}
      >
        <h2 id="files-h" className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold max-md:px-4 max-md:font-mono max-md:font-normal max-md:text-muted">
          Files {t.files.length > 0 && <span className="font-mono font-normal text-muted">{t.files.length}</span>}
        </h2>
        <ul>
          {t.files.map((a) => (
            <li key={a.id} className="flex items-center gap-2.5 border-b border-row py-1 max-md:px-4">
              <button type="button" onClick={() => void openFile(a)} disabled={!files} className="flex h-8 min-w-0 flex-1 items-center gap-3 text-left text-[14px] max-md:h-11">
                <span className="min-w-0 flex-1 truncate underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">{a.name}</span>
                <span className="flex-none font-mono text-[12px] text-muted">{sizeLabel(a.size)}</span>
              </button>
              <button type="button" aria-label={`Remove ${a.name}`} onClick={() => removeFile(a)} disabled={!files} className="grid size-7 place-items-center text-muted hover:text-ink">
                <Close size={8} />
              </button>
            </li>
          ))}
          {uploading.map((name, i) => (
            <li key={`${name}-${i}`} className="flex h-9 items-center gap-3 border-b border-row font-mono text-[12px] text-muted max-md:px-4">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span>Encrypting and uploading…</span>
            </li>
          ))}
        </ul>
        {files ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={`mt-1.5 flex h-14 w-full items-center justify-center gap-2 border border-dashed text-[13px] max-md:mx-4 max-md:w-[calc(100%-2rem)] ${dragOver ? "border-ink text-ink" : "border-hair text-muted hover:border-ink hover:text-ink"}`}
          >
            Drop files here, or press <span className="kbd">F</span>
          </button>
        ) : (
          <p className="mt-1.5 text-[13px] text-muted max-md:px-4">Files can be attached once you're signed in to a prefill account.</p>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {fileError && <p role="alert" className="mt-1.5 text-[13px] text-muted max-md:px-4">{fileError}</p>}
      </section>

      <section aria-labelledby="sub-h" className="px-4 pt-5 max-md:px-0">
        <h2 id="sub-h" className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold max-md:px-4 max-md:font-mono max-md:font-normal max-md:text-muted">
          Subtasks {subs.length > 0 && <span className="font-mono font-normal text-muted">{`${subs.filter((s) => s.done).length}/${subs.length}`}</span>}
        </h2>
        <ul>
          {subs.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2.5 border-b border-row py-1 max-md:px-4">
              <button
                type="button"
                className="cb small"
                aria-pressed={s.done}
                aria-label={(s.done ? "Mark not done: " : "Complete: ") + s.title}
                onClick={() => setSubs(subs.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))}
              >
                {s.done && <Tick size={10} />}
              </button>
              <input
                ref={(el) => void (el ? subRefs.current.set(s.id, el) : subRefs.current.delete(s.id))}
                aria-label="Subtask"
                value={s.title}
                onChange={(e) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))}
                onKeyDown={(e) => {
                  stop(e);
                  if (e.key === "Backspace" && s.title === "") {
                    e.preventDefault();
                    setSubs(subs.filter((x) => x.id !== s.id));
                    subRefs.current.get(subs[i - 1]?.id)?.focus();
                  }
                  if (e.key === "Enter") (e.preventDefault(), document.getElementById("new-sub")?.focus());
                }}
                className={`h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none max-md:h-11 max-md:text-[15px] ${s.done ? "text-muted line-through" : ""}`}
              />
              <button type="button" aria-label={`Delete subtask ${s.title}`} onClick={() => setSubs(subs.filter((x) => x.id !== s.id))} className="grid size-7 place-items-center text-muted hover:text-ink">
                <Close size={8} />
              </button>
            </li>
          ))}
          <li className="flex items-center gap-2.5 py-1 max-md:px-4">
            <span className="grid w-[18px] place-items-center text-muted">
              <Plus />
            </span>
            <input
              id="new-sub"
              aria-label="Add subtask"
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
              onKeyDown={(e) => {
                stop(e);
                if (e.key === "Enter") (e.preventDefault(), addSub());
              }}
              onBlur={addSub}
              placeholder="Add subtask"
              enterKeyHint="enter"
              className="h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted max-md:h-11 max-md:text-[15px]"
            />
          </li>
        </ul>
      </section>

      <section aria-labelledby="notes-h" className="px-4 pt-5">
        <h2 id="notes-h" className="mb-1.5 text-[13px] font-semibold max-md:font-mono max-md:font-normal max-md:text-muted">
          Notes
        </h2>
        <Grow
          aria-labelledby="notes-h"
          value={t.notes}
          onChange={(e) => onEdit({ notes: e.target.value })}
          onKeyDown={stop}
          placeholder="Add notes"
          className="min-h-24 w-full resize-none border border-hair bg-transparent p-2.5 text-[14px] leading-[1.55] outline-none focus:border-ink max-md:text-[15px]"
        />
      </section>

      <p className="mt-auto px-4 pb-4 pt-6 font-mono text-[12px] text-muted max-md:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {`Encrypted on this device · created ${ago(t.created)}${t.updated - t.created > 2000 ? ` · edited ${ago(t.updated)}` : ""}`}
      </p>
    </aside>
  );
}
