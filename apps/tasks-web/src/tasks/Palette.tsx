import { useEffect, useMemo, useRef, useState } from "react";
import { usePhone } from "../device";
import { dueLabel } from "./dates";
import { Search, Swatch } from "./pixels";
import { PATTERNS, type Entry, type List, type Task } from "./types";

export type Command = { id: string; label: string; keys?: string[]; run: () => void };

type Item =
  | { kind: "task"; task: Entry<Task> }
  | { kind: "list"; list: Entry<List> | null }
  | { kind: "tag"; name: string; count: number }
  | { kind: "command"; command: Command };

/** How well `text` matches `q`: whole-word starts beat starts beat anywhere. -1 is no match. */
export function score(text: string, q: string): number {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i < 0) return -1;
  if (i === 0) return 3;
  return /[\s\-_/#]/.test(t[i - 1]) ? 2 : 1;
}

/**
 * Ctrl/Cmd+K: find a task, list or tag, or run a command. "#" searches tags only, ">" commands only.
 */
export function Palette({
  tasks,
  lists,
  tags,
  today,
  commands,
  onTask,
  onList,
  onTag,
  onClose,
}: {
  tasks: Entry<Task>[];
  lists: Entry<List>[];
  tags: Map<string, number>;
  today: string;
  commands: Command[];
  onTask: (t: Entry<Task>) => void;
  onList: (id: string) => void;
  onTag: (name: string) => void;
  onClose: () => void;
}) {
  const phone = usePhone();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const listName = (id: string) => (id ? (lists.find((l) => l.id === id)?.data.name ?? "") : "Inbox");

  const groups = useMemo(() => {
    const raw = q.trim().toLowerCase();
    const mode = raw.startsWith("#") ? "tags" : raw.startsWith(">") ? "commands" : "all";
    const needle = mode === "all" ? raw : raw.slice(1).trim();
    const out: { title: string; items: Item[] }[] = [];
    const rank = <T,>(xs: T[], text: (x: T) => string, extra: (x: T) => number = () => 0) =>
      xs
        .map((x) => [x, needle ? score(text(x), needle) : 0, extra(x)] as const)
        .filter(([, s]) => s >= 0)
        .sort((a, b) => b[1] - a[1] || b[2] - a[2])
        .map(([x]) => x);
    if (mode === "all" && needle) {
      const found = rank(tasks, (t) => `${t.data.title} ${t.data.notes}`, (t) => (t.data.done === null ? 1 : 0)).slice(0, 8);
      if (found.length) out.push({ title: "Tasks", items: found.map((task) => ({ kind: "task", task })) });
      const ls = rank([null, ...lists], (l) => (l ? l.data.name : "Inbox")).slice(0, 4);
      if (ls.length) out.push({ title: "Lists", items: ls.map((list) => ({ kind: "list", list })) });
    }
    if (mode !== "commands" && (needle || mode === "tags")) {
      const ts = rank([...tags.keys()], (t) => t, (t) => tags.get(t) ?? 0).slice(0, 6);
      if (ts.length) out.push({ title: "Tags", items: ts.map((name) => ({ kind: "tag", name, count: tags.get(name) ?? 0 })) });
    }
    if (mode !== "tags") {
      const cs = rank(commands, (c) => c.label);
      if (cs.length) out.push({ title: "Commands", items: cs.map((command) => ({ kind: "command", command })) });
    }
    return out;
  }, [q, tasks, lists, tags, commands]);

  const flat = groups.flatMap((g) => g.items);
  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === "task") onTask(item.task);
    else if (item.kind === "list") onList(item.list?.id ?? "");
    else if (item.kind === "tag") onTag(item.name);
    else item.command.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") (e.preventDefault(), onClose());
    else if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) (e.preventDefault(), setAt((i) => Math.min(flat.length - 1, i + 1)));
    else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) (e.preventDefault(), setAt((i) => Math.max(0, i - 1)));
    else if (e.key === "Enter") (e.preventDefault(), choose(flat[at]));
  };

  let i = -1;
  const row = "flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] data-[on=true]:bg-ink data-[on=true]:text-paper max-md:min-h-12";
  const body = (
    <div onKeyDown={onKey}>
      <div className="flex items-center gap-3 border-b border-ink px-4 py-3">
        <Search />
        <input autoFocus aria-label="Search tasks, lists, tags and commands" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
        <span className="font-mono text-[12px] text-muted max-md:hidden"># for tags, &gt; for commands</span>
      </div>
      <div ref={listRef} role="listbox" aria-label="Results" className="max-h-[min(420px,60dvh)] overflow-y-auto py-1">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="px-4 pb-1 pt-2.5 font-mono text-[11.5px] text-muted">{g.title}</div>
            {g.items.map((item) => {
              const n = ++i;
              const on = n === at;
              const common = { key: n, "data-i": n, "data-on": on, role: "option", "aria-selected": on, className: row, onMouseMove: () => setAt(n), onClick: () => choose(item) } as const;
              if (item.kind === "task") {
                const t = item.task.data;
                return (
                  <button type="button" {...common}>
                    <span className={`size-3.5 flex-none border-[1.5px] border-current ${t.done !== null ? "bg-current" : ""}`} />
                    <span className={`min-w-0 flex-1 truncate ${t.done !== null ? "line-through opacity-60" : ""}`}>{t.title || "Untitled"}</span>
                    <span className="flex flex-none gap-3 font-mono text-[12px] opacity-70">
                      <span>{listName(t.list)}</span>
                      {t.due && <span>{dueLabel(t.due, today)}</span>}
                    </span>
                  </button>
                );
              }
              if (item.kind === "list")
                return (
                  <button type="button" {...common}>
                    {item.list ? <Swatch pattern={PATTERNS[item.list.data.pattern % PATTERNS.length]} /> : <span className="w-3.5" />}
                    <span className="min-w-0 flex-1 truncate">{item.list ? item.list.data.name || "Untitled list" : "Inbox"}</span>
                  </button>
                );
              if (item.kind === "tag")
                return (
                  <button type="button" {...common}>
                    <span className="w-3.5 font-mono">#</span>
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className="font-mono text-[12px] opacity-70">{`${item.count} open`}</span>
                  </button>
                );
              return (
                <button type="button" {...common}>
                  <span className="min-w-0 flex-1 truncate">{item.command.label}</span>
                  <span className="flex gap-1">
                    {item.command.keys?.map((k) => (
                      <span key={k} className="kbd">
                        {k}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && <p className="px-4 py-6 text-center text-[14px] text-muted">Nothing matches.</p>}
      </div>
      <div className="flex gap-4 border-t border-hair bg-paper px-4 py-2 font-mono text-[12px] text-muted max-md:hidden">
        <span>
          <span className="kbd">↑</span> <span className="kbd">↓</span> move
        </span>
        <span>
          <span className="kbd">Enter</span> open
        </span>
        <span>
          <span className="kbd">Esc</span> close
        </span>
      </div>
    </div>
  );

  return (
    <div className={`fixed inset-0 z-50 flex justify-center ${phone ? "items-start pt-[max(12px,env(safe-area-inset-top))]" : "items-start px-8 pt-[12vh]"}`}>
      <button type="button" aria-label="Close" tabIndex={-1} className="scrim absolute inset-0 cursor-default" onClick={onClose} />
      <div role="dialog" aria-modal aria-label="Command palette" className={`enter relative w-full ${phone ? "mx-3" : "max-w-[600px]"} [filter:drop-shadow(4px_4px_0_var(--color-ink))]`}>
        <div className="dialog-notch border border-ink bg-card">{body}</div>
      </div>
    </div>
  );
}
