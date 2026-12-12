import { useState, type ReactNode } from "react";
import { shortDate, dayKey, timeLabel } from "./dates";
import { Swatch } from "./pixels";
import type { Tasks } from "./store";
import { abilities, PATTERNS, type Agent, type Entry, type List } from "./types";

const CONFIG = `{
  "mcpServers": {
    "prefill-tasks": { "command": "prefill", "args": ["mcp", "serve"] }
  }
}`;

const ABILITIES: { key: keyof Agent["can"]; label: string; hint?: string }[] = [
  { key: "add", label: "Add tasks" },
  { key: "complete", label: "Complete tasks" },
  { key: "edit", label: "Edit and move tasks" },
  { key: "delete", label: "Delete tasks", hint: "Never a task with files" },
];

const ago = (ms: number | null) => {
  if (!ms) return "Not yet";
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  if (m < 60 * 48) return "Yesterday";
  return shortDate(dayKey(new Date(ms)));
};

function Toggle({ on, label, hint, disabled, onChange }: { on: boolean; label: string; hint?: string; disabled?: boolean; onChange?: (on: boolean) => void }) {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-row text-[13.5px]">
      <span className="flex-1 py-1.5">
        {label}
        {hint && <span className="block font-mono text-[11.5px] text-muted">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange?.(!on)}
        className="relative h-[22px] w-10 flex-none border border-ink bg-card p-0 after:absolute after:left-[3px] after:top-[3px] after:size-3.5 after:bg-ink aria-checked:bg-ink aria-checked:after:left-[21px] aria-checked:after:bg-paper disabled:opacity-45"
      />
    </div>
  );
}

function H({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 text-[14px] font-semibold">{children}</h3>;
}

/**
 * Agent access: agents connect through the prefill command-line app on the person's computer,
 * which opens the tasks with their key, so the server never sees them. Each agent waits here
 * for approval; what it sees and does is set here, and Revoke deletes its record.
 */
export function Agents({ store, lists, remote, Section }: { store: Tasks; lists: Entry<List>[]; remote: boolean; Section: (p: { id: string; title: string; children: ReactNode }) => ReactNode }) {
  const { agents } = store;
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const picked = agents.find((a) => a.id === open) ?? agents.find((a) => !a.data.approved) ?? null;
  const listName = (id: string) => (id === "" ? "Inbox" : (lists.find((l) => l.id === id)?.data.name ?? null));
  const seen = (a: Agent) => {
    const names = a.lists.map(listName).filter((x): x is string => !!x);
    return names.length ? names.join(", ") : "No lists";
  };
  const feed = agents
    .flatMap((a) => a.data.activity.map((x) => ({ agent: a, x })))
    .filter(({ x }) => x.at > Date.now() - 30 * 86_400_000)
    .sort((p, q) => q.x.at - p.x.at)
    .slice(0, 60);
  const when = (ms: number) => {
    const d = dayKey(new Date(ms));
    return d === dayKey() ? timeLabel(new Date(ms).toTimeString().slice(0, 5)) : d === dayKey(new Date(Date.now() - 86_400_000)) ? "Yesterday" : shortDate(d);
  };
  const edit = (a: Entry<Agent>, patch: Partial<Agent>) => store.editAgent(a.id, patch);

  return (
    <Section id="agents" title="Agent access">
      <p className="border-b border-row px-[18px] py-3.5 text-[13.5px] leading-relaxed text-muted">
        Let an AI agent read and add your tasks through MCP. It talks to prefill on your own computer, which opens your tasks with your key, so our server still never sees them.
      </p>

      <div className="border-b border-row px-[18px] py-3.5">
        <H>Connected agents</H>
        {agents.length === 0 && <p className="font-mono text-[12px] text-muted">No agents yet. Connect one with the steps below; it shows up here to approve.</p>}
        <div role="table" aria-label="Connected agents" className={agents.length ? "border border-ink" : "hidden"}>
          {agents.map((a) => {
            const sel = picked?.id === a.id;
            return (
              <div
                key={a.id}
                role="row"
                className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-row px-3.5 py-2.5 text-[13.5px] last:border-b-0 ${sel ? "bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] shadow-[inset_3px_0_0_var(--color-ink)]" : ""}`}
              >
                <span role="cell" className="min-w-[130px] flex-[1.2] font-medium">
                  {a.data.name}
                  {!a.data.approved && <span className="ml-2 border border-ink px-1.5 font-mono text-[11px] font-normal">Waiting</span>}
                </span>
                <span role="cell" className="min-w-[110px] flex-[1.2]">{a.data.approved ? seen(a.data) : "Nothing yet"}</span>
                <span role="cell" className="min-w-[120px] flex-[1.4]">{a.data.approved ? abilities(a.data) : "Nothing yet"}</span>
                <span role="cell" className="min-w-[80px] flex-[.9] font-mono text-[12px] text-muted">{ago(a.data.lastUsed)}</span>
                <span role="cell" className="ml-auto flex gap-1.5">
                  {confirm === a.id ? (
                    <>
                      <button type="button" className="nbtn solid h-8" onClick={() => (setConfirm(null), setOpen(null), void store.revokeAgent(a.id))}>
                        Revoke {a.data.name}
                      </button>
                      <button type="button" className="nbtn h-8" onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      {!a.data.approved && (
                        <button type="button" className="nbtn solid h-8" onClick={() => (edit(a, { approved: true, lists: a.data.lists.length ? a.data.lists : [""] }), setOpen(a.id))}>
                          Approve
                        </button>
                      )}
                      <button type="button" className="nbtn h-8" aria-pressed={sel} onClick={() => setOpen(sel ? null : a.id)}>
                        Edit
                      </button>
                      <button type="button" className="nbtn h-8" onClick={() => setConfirm(a.id)}>
                        {a.data.approved ? "Revoke" : "Deny"}
                      </button>
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {picked && (
        <div className="flex flex-wrap gap-7 border-b border-row px-[18px] py-3.5">
          <div className="min-w-0 flex-[1_1_300px]">
            <H>What {picked.data.name} can do</H>
            <Toggle on label="Read tasks in chosen lists" hint={picked.data.approved ? "Always, while it's approved" : "Once you approve it"} disabled />
            {ABILITIES.map((x) => (
              <Toggle key={x.key} on={picked.data.can[x.key]} label={x.label} hint={x.hint} onChange={(on) => edit(picked, { can: { ...picked.data.can, [x.key]: on } })} />
            ))}
            <Toggle on={false} label="Share lists or invite people" hint="Never allowed" disabled />
            {picked.data.client !== picked.data.name && <p className="mt-2 font-mono text-[11.5px] text-muted">Connected as “{picked.data.client}”.</p>}
          </div>
          <fieldset className="min-w-0 flex-[0_1_220px]">
            <legend className="mb-2 text-[14px] font-semibold">Lists it can see</legend>
            {[{ id: "", name: "Inbox", pattern: null as string | null }, ...lists.map((l) => ({ id: l.id, name: l.data.name, pattern: PATTERNS[l.data.pattern % PATTERNS.length] }))].map((l) => {
              const on = picked.data.lists.includes(l.id);
              return (
                <label key={l.id || "inbox"} className="flex min-h-[34px] items-center gap-2.5 text-[13.5px]">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => edit(picked, { lists: on ? picked.data.lists.filter((x) => x !== l.id) : [...picked.data.lists, l.id] })}
                    className="size-4 accent-[var(--color-ink)]"
                  />
                  {l.pattern ? <Swatch pattern={l.pattern} size={12} /> : <span className="size-3 flex-none border border-ink" aria-hidden />}
                  {l.name}
                </label>
              );
            })}
          </fieldset>
        </div>
      )}

      <div className="border-b border-row px-[18px] py-3.5">
        <H>
          Activity <span className="font-mono text-[12px] font-normal text-muted">kept 30 days</span>
        </H>
        {note && (
          <p role="status" className="mb-2 font-mono text-[12px]">
            {note}
          </p>
        )}
        {feed.length === 0 && <p className="font-mono text-[12px] text-muted">Nothing yet. What agents read and change shows here.</p>}
        {feed.map(({ agent, x }) => (
          <div key={`${agent.id}-${x.at}`} className="grid min-h-9 grid-cols-[80px_1fr_auto] items-center gap-2.5 border-b border-row text-[13px] last:border-b-0">
            <span className="font-mono text-[11.5px] text-muted">{when(x.at)}</span>
            <span className={x.undone ? "text-muted line-through" : ""}>
              <b className="font-medium">{agent.data.name}</b> {x.text}
            </span>
            {x.undo && !x.undone ? (
              <button type="button" className="nbtn h-[26px]" onClick={() => setNote(store.undoAgent(agent.id, x.at))}>
                Undo
              </button>
            ) : x.undone ? (
              <span className="font-mono text-[11.5px] text-muted">Undone</span>
            ) : (
              <span />
            )}
          </div>
        ))}
      </div>

      <div className="px-[18px] py-3.5">
        <H>Connect an agent</H>
        <ol className="flex flex-col gap-4">
          <li className="flex items-start gap-3">
            <span className="grid size-6 flex-none place-items-center bg-ink font-mono text-[12px] text-paper">1</span>
            <div className="min-w-0 flex-1 text-[13.5px] leading-normal">
              On your computer, install the prefill command-line app and unlock it once with your prefill account:
              <pre className="mt-2 overflow-auto bg-ink px-3 py-2.5 font-mono text-[12px] leading-normal text-paper">prefill unlock</pre>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="grid size-6 flex-none place-items-center bg-ink font-mono text-[12px] text-paper">2</span>
            <div className="min-w-0 flex-1 text-[13.5px] leading-normal">
              Add it to your agent's MCP settings:
              <pre className="mt-2 overflow-auto bg-ink px-3 py-2.5 font-mono text-[12px] leading-normal text-paper">{CONFIG}</pre>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="grid size-6 flex-none place-items-center bg-ink font-mono text-[12px] text-paper">3</span>
            <div className="min-w-0 flex-1 text-[13.5px] leading-normal">The first time the agent asks for your tasks, it shows up here. Approve it and choose its lists.</div>
          </li>
        </ol>
        <p className="mt-4 border border-hair px-3 py-2.5 font-mono text-[12px] text-muted">
          {remote
            ? "Agents work only while prefill runs and is unlocked on your computer. Stop it, or press Revoke, and access stops."
            : "Agents need a signed-in account; sample data stays in this browser."}
        </p>
      </div>
    </Section>
  );
}
