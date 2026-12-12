import { useEffect, useMemo, useRef, useState } from "react";
import { usePhone } from "../device";
import { errorMessage } from "../api";
import { Search } from "./pixels";
import { searchPages, type NotePage, type NotesSource } from "./notePages";
import type { NoteLink, Place, PlaceReminder } from "./types";

/** The same notched, shadowed box as the command palette. */
function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const phone = usePhone();
  return (
    <div className={`fixed inset-0 z-50 flex justify-center ${phone ? "items-start pt-[max(12px,env(safe-area-inset-top))]" : "items-start px-8 pt-[12vh]"}`}>
      <button type="button" aria-label="Close" tabIndex={-1} className="scrim absolute inset-0 cursor-default" onClick={onClose} />
      <div role="dialog" aria-modal aria-label={label} className={`enter relative w-full ${phone ? "mx-3" : "max-w-[560px]"} [filter:drop-shadow(4px_4px_0_var(--color-ink))]`}>
        <div className="dialog-notch border border-ink bg-card">{children}</div>
      </div>
    </div>
  );
}

function Footer({ children, onCancel, ok, onOk, disabled }: { children?: React.ReactNode; onCancel: () => void; ok: string; onOk: () => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-3 border-t border-hair bg-paper px-4 py-2.5">
      <span className="min-w-0 flex-1 font-mono text-[12px] text-muted max-md:hidden">{children}</span>
      <button type="button" onClick={onCancel} className="flex h-9 items-center gap-2 border border-ink px-3 text-[14px] max-md:h-11 max-md:flex-1 max-md:justify-center">
        Cancel <span className="kbd max-md:hidden">Esc</span>
      </button>
      <button type="button" disabled={disabled} onClick={onOk} className="flex h-9 items-center gap-2 border border-ink bg-ink px-3 text-[14px] text-paper disabled:opacity-40 max-md:h-11 max-md:flex-1 max-md:justify-center">
        {ok} <span className="kbd max-md:hidden">Enter</span>
      </button>
    </div>
  );
}

/**
 * N: find a Notes page to link to this task, or make one from it. The pages are read and searched
 * on this device; the server only ever hands over their encrypted records.
 */
export function NoteLinkDialog({
  title,
  notes,
  linked,
  onLink,
  onClose,
}: {
  title: string;
  notes: NotesSource;
  linked: NoteLink[];
  onLink: (link: NoteLink) => void;
  onClose: () => void;
}) {
  const [pages, setPages] = useState<NotePage[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const linkedIds = useMemo(() => new Set(linked.map((l) => l.id)), [linked]);

  useEffect(() => {
    let live = true;
    notes.pages().then(
      (p) => live && setPages(p),
      (e) => live && setFailed(errorMessage(e)),
    );
    return () => void (live = false);
  }, [notes]);

  const found = useMemo(() => (pages ? searchPages(pages, q).slice(0, 30) : []), [pages, q]);
  // The last row is always "New Notes page from this task".
  const count = found.length + 1;
  useEffect(() => setAt(0), [q]);
  useEffect(() => listRef.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }), [at]);

  const make = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await notes.create(title.trim() || "Untitled", "");
      onLink({ id: p.id, title: p.title, where: p.where });
      onClose();
    } catch (e) {
      setFailed(errorMessage(e));
      setBusy(false);
    }
  };
  const choose = (i: number) => {
    if (i === found.length) return void make();
    const p = found[i];
    if (!p) return;
    if (!linkedIds.has(p.id)) onLink({ id: p.id, title: p.title, where: p.where });
    onClose();
  };
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") (e.preventDefault(), onClose());
    else if (e.key === "ArrowDown") (e.preventDefault(), setAt((i) => Math.min(count - 1, i + 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setAt((i) => Math.max(0, i - 1)));
    else if (e.key === "Enter") (e.preventDefault(), choose(at));
  };

  const row = "flex w-full items-start gap-3 px-4 py-2.5 text-left data-[on=true]:bg-ink data-[on=true]:text-paper max-md:min-h-12";
  return (
    <Modal label="Link a Notes page" onClose={onClose}>
      <div onKeyDown={onKey}>
        <div className="border-b border-hair px-4 pb-1 pt-3 font-mono text-[12px] text-muted">
          Link a Notes page to: <span className="text-ink">{title || "Untitled"}</span>
        </div>
        <div className="flex items-center gap-3 border-b border-ink px-4 py-3">
          <Search />
          <input autoFocus aria-label="Search Notes pages" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your pages" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
          <span className="kbd max-md:hidden">N</span>
        </div>
        <div ref={listRef} role="listbox" aria-label="Notes pages" className="max-h-[min(380px,55dvh)] overflow-y-auto py-1">
          {failed && <p className="px-4 py-3 text-[14px] text-muted">{`Couldn't read your Notes pages. ${failed}`}</p>}
          {!pages && !failed && <p className="px-4 py-3 font-mono text-[12px] text-muted">Opening your pages on this device…</p>}
          {pages && found.length === 0 && <p className="px-4 py-3 text-[14px] text-muted">{pages.length ? "No page matches." : "You have no Notes pages yet."}</p>}
          {found.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === at} data-i={i} data-on={i === at} className={row} onMouseMove={() => setAt(i)} onClick={() => choose(i)}>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-[14px] font-medium">{p.title}</span>
                  {p.where && <span className="flex-none font-mono text-[11.5px] opacity-70">{p.where}</span>}
                </span>
                {p.snippet && <span className="block truncate text-[13px] opacity-70">{p.snippet}</span>}
              </span>
              {linkedIds.has(p.id) ? <span className="flex-none font-mono text-[11.5px] opacity-70">Linked</span> : i === at && <span className="kbd flex-none max-md:hidden">Enter</span>}
            </button>
          ))}
          <button type="button" role="option" aria-selected={at === found.length} data-i={found.length} data-on={at === found.length} disabled={busy} className={`${row} border-t border-hair`} onMouseMove={() => setAt(found.length)} onClick={() => void make()}>
            <span className="w-3 font-mono">+</span>
            <span className="flex-1 text-[14px]">{busy ? "Making the page…" : "New Notes page from this task"}</span>
          </button>
        </div>
        <p className="border-t border-hair px-4 py-2.5 text-[12.5px] leading-[1.5] text-muted">
          Tasks opens your Notes pages with the same prefill account key. They are read and searched on this device only.
        </p>
        <Footer onCancel={onClose} ok={at === found.length ? "Make page" : "Link page"} onOk={() => choose(at)} disabled={!pages && at !== found.length}>
          <span className="kbd">↑</span> <span className="kbd">↓</span> to move
        </Footer>
      </div>
    </Modal>
  );
}

const RADII = [100, 250, 500] as const;

/**
 * O: remind on arriving at or leaving a place. Places are saved by name in the encrypted
 * settings; a new one takes this device's location, which stays inside the task's record.
 */
export function PlaceDialog({
  title,
  current,
  places,
  onSave,
  onPlaces,
  onClose,
}: {
  title: string;
  current: PlaceReminder | null;
  places: Place[];
  onSave: (r: PlaceReminder | null) => void;
  onPlaces: (next: Place[]) => void;
  onClose: () => void;
}) {
  const [when, setWhen] = useState<PlaceReminder["when"]>(current?.when ?? "arrive");
  const [radius, setRadius] = useState<PlaceReminder["radius"]>(current?.radius ?? 100);
  const [once, setOnce] = useState(current?.once ?? false);
  const [pick, setPick] = useState<string | null>(current?.place.id ?? places[0]?.id ?? null);
  const [adding, setAdding] = useState(places.length === 0);
  const [name, setName] = useState("");
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The reminder's own copy, so it still works if the saved place is later removed.
  const all = useMemo(() => (current && !places.some((p) => p.id === current.place.id) ? [...places, current.place] : places), [places, current]);
  const chosen = all.find((p) => p.id === pick) ?? null;

  const addHere = () => {
    const n = name.trim();
    if (!n) return setProblem("Give the place a name first, like Home.");
    if (!("geolocation" in navigator)) return setProblem("This browser can't tell where you are.");
    setLocating(true);
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p: Place = { id: crypto.randomUUID(), name: n, lat: +pos.coords.latitude.toFixed(5), lng: +pos.coords.longitude.toFixed(5) };
        onPlaces([...places, p]);
        setPick(p.id);
        setName("");
        setAdding(false);
        setLocating(false);
      },
      (e) => {
        setLocating(false);
        setProblem(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site in your browser." : "Couldn't find where you are. Try again outside or near a window.");
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  const save = () => {
    if (!chosen) return;
    onSave({ place: chosen, when, radius, once });
    onClose();
  };
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") (e.preventDefault(), onClose());
    else if (e.key === "Enter" && !(e.target instanceof HTMLInputElement && e.target.type === "text")) (e.preventDefault(), save());
  };

  const seg = (on: boolean) => `h-9 flex-1 border-l border-ink first:border-l-0 text-[14px] max-md:h-11 ${on ? "bg-ink text-paper" : ""}`;
  return (
    <Modal label="Remind me at a place" onClose={onClose}>
      <div onKeyDown={onKey} className="flex flex-col">
        <div className="border-b border-ink px-4 py-3">
          <h2 className="text-[16px] font-semibold">Remind me at a place</h2>
          <p className="truncate font-mono text-[12px] text-muted">{title || "Untitled"}</p>
        </div>
        <div className="flex flex-col gap-3 px-4 py-3">
          <div role="radiogroup" aria-label="When" className="flex border border-ink">
            <button type="button" role="radio" aria-checked={when === "arrive"} className={seg(when === "arrive")} onClick={() => setWhen("arrive")}>
              When I arrive
            </button>
            <button type="button" role="radio" aria-checked={when === "leave"} className={seg(when === "leave")} onClick={() => setWhen("leave")}>
              When I leave
            </button>
          </div>
          <div role="radiogroup" aria-label="How close" className="flex border border-ink font-mono">
            {RADII.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={radius === r} className={seg(radius === r)} onClick={() => setRadius(r)}>
                {`${r} m`}
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Place" className="border border-hair">
            {all.map((p) => (
              <div key={p.id} className="flex items-center border-b border-row last:border-b-0">
                <button type="button" role="radio" aria-checked={pick === p.id} onClick={() => setPick(p.id)} className={`flex min-h-10 flex-1 items-center gap-3 px-3 text-left text-[14px] max-md:min-h-12 ${pick === p.id ? "bg-ink text-paper" : ""}`}>
                  <span className={`size-3 flex-none rounded-full border-[1.5px] border-current ${pick === p.id ? "bg-current" : ""}`} />
                  <span className="flex-1 truncate">{p.name}</span>
                  <span className="font-mono text-[11.5px] opacity-70">saved</span>
                </button>
                {places.some((x) => x.id === p.id) && (
                  <button
                    type="button"
                    aria-label={`Forget ${p.name}`}
                    onClick={() => {
                      onPlaces(places.filter((x) => x.id !== p.id));
                      if (pick === p.id && current?.place.id !== p.id) setPick(null);
                    }}
                    className="h-10 px-3 font-mono text-[12px] text-muted hover:text-ink"
                  >
                    Forget
                  </button>
                )}
              </div>
            ))}
            {adding ? (
              <div className="flex flex-wrap items-center gap-2 p-2">
                <input
                  autoFocus
                  type="text"
                  aria-label="Place name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addHere())}
                  placeholder="Name, like Home"
                  className="h-9 min-w-0 flex-1 border border-hair bg-transparent px-2 text-[14px] outline-none focus:border-ink max-md:h-11"
                />
                <button type="button" disabled={locating} onClick={addHere} className="h-9 border border-ink px-3 text-[14px] disabled:opacity-50 max-md:h-11">
                  {locating ? "Finding you…" : "Save where I am"}
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setAdding(true)} className="flex min-h-10 w-full items-center gap-3 px-3 text-left text-[14px] text-muted hover:text-ink">
                <span className="w-3 font-mono">+</span> Save a new place
              </button>
            )}
          </div>
          {problem && <p className="text-[13px] text-muted">{problem}</p>}
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} className="size-4 accent-[var(--color-ink)]" />
            Only the first time, then turn off
          </label>
          <p className="text-[12.5px] leading-[1.5] text-muted">
            Place reminders run in the prefill phone app. Your phone watches the place itself, and where you are never reaches our server. You can set one on the web, and it fires on your phones.
          </p>
        </div>
        {current && (
          <button
            type="button"
            onClick={() => {
              onSave(null);
              onClose();
            }}
            className="border-t border-hair px-4 py-2.5 text-left text-[14px] text-muted hover:text-ink"
          >
            Remove the place reminder
          </button>
        )}
        <Footer onCancel={onClose} ok="Set reminder" onOk={save} disabled={!chosen}>
          <span className="kbd">O</span> sets a place
        </Footer>
      </div>
    </Modal>
  );
}

/** "When I arrive at Home", "When I leave Office · 250 m". */
export function placeLabel(r: PlaceReminder): string {
  const at = r.when === "arrive" ? `When I arrive at ${r.place.name}` : `When I leave ${r.place.name}`;
  return `${at}${r.radius !== 100 ? ` · ${r.radius} m` : ""}${r.once ? " · once" : ""}`;
}
