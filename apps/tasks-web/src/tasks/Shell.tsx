import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePhone } from "../device";
import { Loading } from "../ui";
import { dayKey, parseDay, sameDay, setClock, setWeekStart, shortDate, startOfWeek } from "./dates";
import { Back, Collapse, Mark, Menu, Search } from "./pixels";
import { QuickAdd, type QuickDefaults } from "./QuickAdd";
import { Sidebar, SyncLine } from "./Sidebar";
import { useTasks, type Backend } from "./store";
import type { RowContext } from "./TaskRow";
import { LogbookScreen, UpcomingScreen } from "./Timeline";
import { ListScreen, ListsScreen, TodayScreen } from "./Views";
import { DatePicker, type PickerFocus } from "./DatePicker";
import { useReminderSync } from "./reminders";
import { TagScreen } from "./TagScreen";
import { Palette, type Command } from "./Palette";
import { Shortcuts } from "./Shortcuts";
import { Detail, type DetailFocus } from "./Detail";
import { Settings } from "./Settings";
import { Board } from "./Board";
import { Calendar } from "./Calendar";
import { Heading } from "./Views";
import type { Priority, Task } from "./types";
import { NoteLinkDialog, PlaceDialog } from "./Extras";
import { sweepTrash, trashFiles, untrashFiles } from "./files";
import { bySection, counts as countAll, inList, orderBetween, retag, logbook as logbookOf, sortLists, tagNames, today as todayOf, upcoming as upcomingOf, viewFromPath, viewPath, withTag, type View } from "./views";

/** How long a completed task stays in place with Undo before it moves away. */
const UNDO_MS = 4000;

/** Today's date, updated when the day turns over while the app is open. */
function useDay(): string {
  const [day, setDay] = useState(dayKey);
  useEffect(() => {
    const t = setInterval(() => setDay((d) => (d === dayKey() ? d : dayKey())), 30_000);
    return () => clearInterval(t);
  }, []);
  return day;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** How long a deleted task can be brought back. */
const DELETE_UNDO_MS = 6000;

export function TasksApp({
  backend,
  account,
  settingsAt,
  onUsage,
  remote = true,
}: {
  backend: Backend;
  /** The account parts of settings (profile, security, plan); none on sample data. */
  account?: (close: () => void) => React.ReactNode;
  /** Open settings at this part straight away (coming back from the payment page). */
  settingsAt?: string;
  onUsage?: (bytes: number) => void;
  remote?: boolean;
}) {
  const store = useTasks(backend, onUsage);
  const { prefs } = store;
  // Settings that change how dates read, before anything is drawn.
  setClock(prefs.clock);
  setWeekStart(prefs.weekStart);
  useReminderSync(store.tasks, store.status === "ready", remote, { dateOnlyTime: prefs.dateOnlyTime, quiet: prefs.quiet });
  const [settings, setSettings] = useState<string | null>(settingsAt ?? null);
  const onSettings = useCallback(() => setSettings((s) => (s === null ? "" : null)), []);
  // The notification's snooze buttons are drawn by the service worker, which can't read the
  // encrypted settings: it gets the choices (and nothing else) through its own cache.
  const snoozeKey = prefs.snooze.join(",");
  useEffect(() => {
    if (!remote || typeof caches === "undefined") return;
    void caches
      .open("prefill-prefs-tasks")
      .then((c) => c.put("/__prefs", new Response(JSON.stringify({ snooze: prefs.snooze, morning: prefs.dateOnlyTime ?? "09:00" }), { headers: { "Content-Type": "application/json" } })))
      .catch(() => {});
  }, [remote, snoozeKey, prefs.dateOnlyTime]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = usePhone();
  const day = useDay();
  const [view, setView] = useState<View>(() => viewFromPath(location.pathname));
  const [quick, setQuick] = useState<QuickDefaults | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [recent, setRecent] = useState<ReadonlySet<string>>(new Set());
  const [lastDone, setLastDone] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [detailFocus, setDetailFocus] = useState<DetailFocus>(null);
  const [picker, setPicker] = useState<{ id: string; focus: PickerFocus } | null>(null);
  /** The Notes link (N) or place reminder (O) dialog, for one task. */
  const [extra, setExtra] = useState<{ id: string; kind: "link" | "place" } | null>(null);
  const [deleted, setDeleted] = useState<Task | null>(null);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const deletedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // ── navigation: each view has its own address, and Back works
  const go = useCallback((v: View) => {
    if (viewPath(v) !== location.pathname) history.pushState(null, "", viewPath(v));
    setView(v);
    setSelected(null);
    setOpen(null);
    document.querySelector("main")?.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const onPop = () => setView(viewFromPath(location.pathname));
    addEventListener("popstate", onPop);
    if (location.pathname === "/" || location.pathname === "") history.replaceState(null, "", viewPath(view));
    return () => removeEventListener("popstate", onPop);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The phone app's "New task" shortcut from the home screen.
  useEffect(() => {
    if (new URLSearchParams(location.search).has("new")) {
      history.replaceState(null, "", location.pathname);
      setQuick({ list: "", due: null });
    }
  }, []);

  const lists = useMemo(() => sortLists(store.lists), [store.lists]);
  const listName = useCallback((id: string) => (id ? (lists.find((l) => l.id === id)?.data.name ?? null) : "Inbox"), [lists]);
  const c = useMemo(() => countAll(store.tasks, day), [store.tasks, day]);
  const tags = useMemo(() => tagNames(c), [c]);

  // A list or tag that went away (deleted on another device) sends you back to Today.
  useEffect(() => {
    if (store.status !== "ready") return;
    if (view.kind === "list" && !lists.some((l) => l.id === view.id)) go({ kind: "today" });
  }, [store.status, view, lists, go]);

  // ── completing, with a short window to undo
  const toggle = useCallback(
    (id: string) => {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const done = t.data.done === null;
      store.setDone(id, done);
      clearTimeout(timers.current.get(id));
      if (done) {
        setRecent((r) => new Set(r).add(id));
        setLastDone(id);
        timers.current.set(
          id,
          setTimeout(() => {
            setRecent((r) => {
              const n = new Set(r);
              n.delete(id);
              return n;
            });
            setLastDone((l) => (l === id ? null : l));
          }, UNDO_MS),
        );
      } else {
        setRecent((r) => {
          const n = new Set(r);
          n.delete(id);
          return n;
        });
        setLastDone((l) => (l === id ? null : l));
      }
    },
    [store],
  );
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // ── deleting, with Undo for a few seconds (it comes back as a new copy)
  const removeTask = useCallback(
    (id: string) => {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      void store.removeTask(id);
      // Its files are deleted once Undo is gone; a closed tab finishes the job next time.
      if (backend.files && t.data.files.length) {
        trashFiles(t.data.files.map((f) => f.id), Date.now() + DELETE_UNDO_MS);
        const files = backend.files;
        setTimeout(() => void sweepTrash(files), DELETE_UNDO_MS + 500);
      }
      setOpen((o) => (o === id ? null : o));
      setSelected((s) => (s === id ? null : s));
      setDeleted(t.data);
      clearTimeout(deletedTimer.current);
      deletedTimer.current = setTimeout(() => setDeleted(null), DELETE_UNDO_MS);
    },
    [store, backend],
  );
  useEffect(() => {
    if (backend.files) void sweepTrash(backend.files);
  }, [backend]);
  const restore = () => {
    if (!deleted) return;
    untrashFiles(deleted.files.map((f) => f.id));
    const id = store.addTask(deleted);
    setDeleted(null);
    setSelected(id);
  };
  const duplicate = (id: string) => {
    const t = store.tasks.find((x) => x.id === id);
    if (!t) return;
    // Files belong to one task: a copy keeps the links but not the files.
    const copy = store.addTask({ ...t.data, title: t.data.title, done: null, files: [], created: Date.now(), order: t.data.order + 0.5 });
    setSelected(copy);
    setOpen(copy);
  };

  // ── what this view shows
  const ctx: RowContext = {
    today: day,
    listName: (id) => listName(id),
    recent,
    selected,
    onToggle: toggle,
    onSelect: setSelected,
    onOpen: (id) => (setSelected(id), setOpen(id), setDetailFocus(null)),
    onTag: (name) => go({ kind: "tag", name }),
    hideTags: !prefs.showTags,
  };

  // Finished tasks stay in place until the end of the day, or go to the Logbook right away.
  const keepDone = prefs.logbookAfter === "day";
  const todayView = useMemo(() => {
    const v = todayOf(store.tasks, day, recent);
    return keepDone ? v : { ...v, doneEarlier: [] };
  }, [store.tasks, day, recent, keepDone]);
  const current = view.kind === "list" ? lists.find((l) => l.id === view.id) : undefined;
  const listView = useMemo(() => {
    const v = view.kind === "inbox" ? inList(store.tasks, "", recent) : view.kind === "list" ? inList(store.tasks, view.id, recent) : view.kind === "tag" ? withTag(store.tasks, view.name, recent) : null;
    return v && { ...v, done: keepDone ? v.done.filter((t) => sameDay(t.data.done!, day)) : [] };
  }, [store.tasks, view, recent, keepDone, day]);

  const [logList, setLogList] = useState<string | null>(null);
  const upcomingView = useMemo(() => (view.kind === "upcoming" ? upcomingOf(store.tasks, day, 14, recent) : null), [store.tasks, view.kind, day, recent]);
  const logbookView = useMemo(() => (view.kind === "logbook" ? logbookOf(store.tasks, day, logList) : null), [store.tasks, view.kind, day, logList, prefs.weekStart]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The rows on screen, top to bottom, for J and K. */
  const visible = useMemo(() => {
    if (view.kind === "today") return [...todayView.overdue, ...todayView.due].map((t) => t.id);
    if (upcomingView) return upcomingView.groups.flatMap((g) => g.tasks.map((t) => t.id));
    if (!listView) return [];
    const sections = view.kind === "list" ? (lists.find((l) => l.id === view.id)?.data.sections ?? []) : [];
    return bySection(listView.open, sections).flatMap((g) => g.tasks.map((t) => t.id));
  }, [view, todayView, listView, upcomingView, lists]);

  /** New tasks land where you are: due today on Today, in the list you have open. */
  const defaults = (): QuickDefaults => {
    const home = lists.some((l) => l.id === prefs.defaultList) ? prefs.defaultList : "";
    if (view.kind === "today") return { list: home, due: day };
    if (view.kind === "list") return { list: view.id, due: null };
    if (view.kind === "inbox") return { list: "", due: null };
    return { list: home, due: null };
  };

  // ── keys: C, Shift+C, J/K, X or Space, Z, G then I/T/U/L
  const pendingG = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settings !== null) return; // settings has its own keys
      // Ctrl/Cmd+K and Ctrl/Cmd+, work from anywhere, even while typing.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !quick && !picker) {
        if (e.key.toLowerCase() === "k") return (e.preventDefault(), setPalette((p) => !p));
        if (e.key === ",") return (e.preventDefault(), onSettings());
      }
      if (palette || help) return;
      if (quick || picker || extra || e.defaultPrevented || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const k = e.key.toLowerCase();
      if (Date.now() - pendingG.current < 1200) {
        pendingG.current = 0;
        const to: Record<string, View> = { i: { kind: "inbox" }, t: { kind: "today" }, u: { kind: "upcoming" }, l: { kind: "logbook" }, c: { kind: "calendar" } };
        if (to[k]) (e.preventDefault(), go(to[k]));
        return;
      }
      const move = (by: number) => {
        if (!visible.length) return;
        const i = selected ? visible.indexOf(selected) : -1;
        const next = visible[Math.max(0, Math.min(visible.length - 1, i < 0 ? (by > 0 ? 0 : visible.length - 1) : i + by))];
        setSelected(next);
        document.querySelector(`[data-task="${next}"]`)?.scrollIntoView({ block: "nearest" });
      };
      switch (k) {
        case "c":
          e.preventDefault();
          setQuick(defaults());
          break;
        case "g":
          pendingG.current = Date.now();
          break;
        case "j":
        case "arrowdown":
          e.preventDefault();
          move(1);
          break;
        case "k":
        case "arrowup":
          e.preventDefault();
          move(-1);
          break;
        case "x":
        case " ":
          if (selected) (e.preventDefault(), toggle(selected));
          break;
        case "z":
          if (lastDone) (e.preventDefault(), toggle(lastDone));
          break;
        case "enter":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("title"));
          break;
        case "d":
        case "r":
        case "b":
          if (selected) (e.preventDefault(), setPicker({ id: selected, focus: k === "d" ? "date" : k === "r" ? "repeat" : "remind" }));
          break;
        case "e":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("estimate"));
          break;
        case "n":
        case "o":
          if (selected) (e.preventDefault(), setOpen(selected), setExtra({ id: selected, kind: k === "n" ? "link" : "place" }));
          break;
        case "f":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("file"));
          break;
        case "m":
        case "t":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus(k === "m" ? "list" : "tag"));
          break;
        case "0":
        case "1":
        case "2":
        case "3":
          if (selected) (e.preventDefault(), store.editTask(selected, { priority: Number(k) as Priority }));
          break;
        case "delete":
        case "backspace":
          if (selected) (e.preventDefault(), removeTask(selected));
          break;
        case "?":
          e.preventDefault();
          setHelp(true);
          break;
        case "/":
          e.preventDefault();
          setPalette(true);
          break;
        case "escape":
          if (open) setOpen(null);
          else setSelected(null);
          break;
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (store.status === "loading") return <Loading label="Opening your tasks" />;
  if (store.status === "error") {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center text-[14.5px]">
        <div>
          <p>{store.error ?? "Couldn't load your tasks."}</p>
          <button type="button" onClick={store.retry} className="mt-3 font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Try again
          </button>
        </div>
      </main>
    );
  }

  const openQuick = () => setQuick(defaults());
  const wide = (view.kind === "list" && current?.data.layout === "board") || view.kind === "calendar";
  const retagAll = (from: string, to: string) => {
    for (const [id, next] of retag(store.tasks, from, to)) store.editTask(id, { tags: next });
  };
  /** New tasks given a time get the default reminder from settings. */
  const withRemind = <T extends Partial<Task>>(t: T): T => (t.time && (t.remind ?? null) === null && prefs.remindDefault !== null ? { ...t, remind: prefs.remindDefault } : t);

  const listHeaderRight = (l: (typeof lists)[number]) => (
    <div className="flex items-center gap-3">
      <div role="group" aria-label="Show as" className="flex border border-ink font-mono text-[12px] [&>button]:h-[30px] [&>button]:px-3 [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper">
        <button type="button" aria-pressed={l.data.layout !== "board"} onClick={() => store.editList(l.id, { layout: "list" })}>
          List
        </button>
        <button type="button" aria-pressed={l.data.layout === "board"} onClick={() => store.editList(l.id, { layout: "board" })} className="border-l border-ink">
          Board
        </button>
      </div>
      <ListMenu name={l.data.name} onRename={(n) => store.renameList(l.id, n)} onDelete={() => (void store.removeList(l.id), go({ kind: "inbox" }))} />
    </div>
  );

  if (settings !== null) {
    return <Settings store={store} lists={lists} account={account?.(() => setSettings(null))} remote={remote} section={settings || undefined} onRetag={retagAll} onClose={() => setSettings(null)} />;
  }
  let title = "Today";
  let body: React.ReactNode;
  switch (view.kind) {
    case "today":
      body = (
        <TodayScreen
          v={todayView}
          ctx={ctx}
          day={day}
          onAdd={openQuick}
          onUpcoming={() => go({ kind: "upcoming" })}
          onMoveAll={() => todayView.overdue.forEach((t) => store.editTask(t.id, { due: day }))}
        />
      );
      break;
    case "inbox":
      title = "Inbox";
      body = <ListScreen title="Inbox" sub={`${listView!.open.length} open · no list yet`} v={listView!} ctx={{ ...ctx, hideList: true }} onAdd={openQuick} addLabel="Add to Inbox" empty="inbox" />;
      break;
    case "list":
      title = current?.data.name ?? "List";
      if (current && current.data.layout === "board") {
        const list = current;
        const weekStart = parseDay(startOfWeek(day)).getTime();
        body = (
          <>
            <Heading title={list.data.name || "Untitled list"} sub={`${listView!.open.length} open · ${Math.max(1, list.data.sections.length)} ${list.data.sections.length > 1 ? "sections" : "section"}`} swatch={list.data.pattern} right={listHeaderRight(list)} />
            <Board
              open={listView!.open}
              doneThisWeek={store.tasks.filter((t) => t.data.list === list.id && t.data.done !== null && t.data.done >= weekStart).sort((a, b) => b.data.done! - a.data.done!)}
              sections={list.data.sections}
              ctx={{ ...ctx, hideList: true }}
              onAdd={(section) => setQuick({ list: list.id, due: null, section })}
              onSections={(sections) => store.editList(list.id, { sections })}
              onMove={(id, section, index) => {
                const col = bySection(listView!.open, list.data.sections).find((g) => (g.section?.id ?? null) === section)?.tasks.filter((t) => t.id !== id) ?? [];
                store.editTask(id, { section, order: orderBetween(col[index - 1]?.data.order, col[index]?.data.order) });
              }}
            />
          </>
        );
        break;
      }
      body = current ? (
        <ListScreen
          title={current.data.name || "Untitled list"}
          sub={`${listView!.open.length} open`}
          swatch={current.data.pattern}
          v={listView!}
          ctx={{ ...ctx, hideList: true }}
          onAdd={openQuick}
          addLabel={`Add to ${current.data.name}`}
          empty="list"
          sections={current.data.sections}
          onAddIn={(section) => setQuick({ list: current.id, due: null, section })}
          headerRight={listHeaderRight(current)}
        />
      ) : null;
      break;
    case "tag":
      title = `#${view.name}`;
      body = (
        <TagScreen
          key={view.name}
          name={view.name}
          tasks={store.tasks}
          allTags={tags}
          lists={lists}
          ctx={ctx}
          onRename={(to) => {
            for (const [id, next] of retag(store.tasks, view.name, to)) store.editTask(id, { tags: next });
            go({ kind: "tag", name: to });
          }}
          onDelete={() => {
            for (const [id, next] of retag(store.tasks, view.name, "")) store.editTask(id, { tags: next });
            go({ kind: "today" });
          }}
        />
      );
      break;
    case "lists":
      title = "Lists";
      body = <ListsScreen lists={lists} counts={c.lists} onOpen={(id) => go({ kind: "list", id })} onAddList={(n) => store.addList(n)} />;
      break;
    case "upcoming":
      title = "Upcoming";
      body = <UpcomingScreen v={upcomingView!} ctx={ctx} day={day} onCalendar={() => go({ kind: "calendar" })} />;
      break;
    case "calendar":
      title = "Calendar";
      body = <Calendar tasks={store.tasks} today={day} ctx={ctx} phone={phone} onSchedule={(id, due, time) => store.editTask(id, { due, time })} onEstimate={(id, estimate) => store.editTask(id, { estimate })} />;
      break;
    case "logbook":
      title = "Logbook";
      body = (
        <LogbookScreen
          v={logbookView!}
          day={day}
          lists={lists}
          list={logList}
          setList={setLogList}
          listName={listName}
          onReopen={(id) => store.setDone(id, false)}
        />
      );
      break;
  }

  const sidebar = (
    <Sidebar
      view={view}
      go={go}
      lists={lists}
      tags={tags}
      counts={c}
      save={store.save}
      onAddList={(n) => go({ kind: "list", id: store.addList(n) })}
      onSettings={onSettings}
      onCollapse={() => setCollapsed(true)}
    />
  );

  const openTask = open ? store.tasks.find((t) => t.id === open) : undefined;
  const detail = openTask && (
    <Detail
      key={openTask.id}
      task={openTask}
      lists={lists}
      today={day}
      phone={phone}
      focus={detailFocus}
      onEdit={(patch) => store.editTask(openTask.id, patch)}
      onToggle={() => toggle(openTask.id)}
      onDelete={() => removeTask(openTask.id)}
      onDuplicate={() => duplicate(openTask.id)}
      onTag={(name) => go({ kind: "tag", name })}
      onPick={(focus) => setPicker({ id: openTask.id, focus })}
      onClose={() => setOpen(null)}
      files={backend.files}
      noteHref={backend.notes.href}
      onLinkNote={() => setExtra({ id: openTask.id, kind: "link" })}
      onPlace={() => setExtra({ id: openTask.id, kind: "place" })}
      onFocusDone={() => setDetailFocus(null)}
    />
  );
  const extraTask = extra ? store.tasks.find((t) => t.id === extra.id) : undefined;
  const extraEl =
    extraTask &&
    (extra!.kind === "link" ? (
      <NoteLinkDialog
        title={extraTask.data.title}
        notes={backend.notes}
        linked={extraTask.data.links}
        onLink={(l) => store.editTask(extraTask.id, { links: [...extraTask.data.links.filter((x) => x.id !== l.id), l] })}
        onClose={() => setExtra(null)}
      />
    ) : (
      <PlaceDialog
        title={extraTask.data.title}
        current={extraTask.data.place}
        places={prefs.places}
        onSave={(place) => store.editTask(extraTask.id, { place })}
        onPlaces={(places) => store.setPrefs({ places })}
        onClose={() => setExtra(null)}
      />
    ));
  const pickerTask = picker ? store.tasks.find((t) => t.id === picker.id) : undefined;
  const datePicker = pickerTask && (
    <DatePicker
      title={pickerTask.data.title}
      today={day}
      focus={picker!.focus}
      initial={{ due: pickerTask.data.due, time: pickerTask.data.time, repeat: pickerTask.data.repeat, remind: pickerTask.data.remind }}
      remindDefault={prefs.remindDefault}
      onSet={(sched) => (store.editTask(pickerTask.id, sched), setPicker(null))}
      onClose={() => setPicker(null)}
    />
  );
  const toast = deleted && (
    <div role="status" className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 border border-ink bg-ink px-4 py-2.5 text-[14px] text-paper shadow-[3px_3px_0_var(--color-hair)] max-md:bottom-24">
      <span className="max-w-[40ch] truncate">{`Deleted "${deleted.title || "Untitled"}"`}</span>
      <button type="button" onClick={restore} className="font-mono text-[13px] underline underline-offset-4">
        Undo
      </button>
    </div>
  );

  const sel = selected ? store.tasks.find((t) => t.id === selected) : undefined;
  const commands: Command[] = [
    { id: "new", label: "New task", keys: ["C"], run: openQuick },
    ...(sel
      ? [
          { id: "done", label: sel.data.done === null ? "Complete selected task" : "Reopen selected task", keys: ["X"], run: () => toggle(sel.id) },
          { id: "date", label: "Set date for selected task", keys: ["D"], run: () => setPicker({ id: sel.id, focus: "date" }) },
          { id: "tag", label: "Add tag to selected task", keys: ["T"], run: () => (setOpen(sel.id), setDetailFocus("tag")) },
          { id: "move", label: "Move selected task to a list", keys: ["M"], run: () => (setOpen(sel.id), setDetailFocus("list")) },
          { id: "estimate", label: "Estimate the selected task", keys: ["E"], run: () => (setOpen(sel.id), setDetailFocus("estimate")) },
          { id: "link", label: "Link a Notes page to selected task", keys: ["N"], run: () => (setOpen(sel.id), setExtra({ id: sel.id, kind: "link" })) },
          { id: "place", label: "Remind at a place", keys: ["O"], run: () => (setOpen(sel.id), setExtra({ id: sel.id, kind: "place" })) },
          { id: "file", label: "Attach a file to selected task", keys: ["F"], run: () => (setOpen(sel.id), setDetailFocus("file")) },
          { id: "del", label: "Delete selected task", keys: ["Del"], run: () => removeTask(sel.id) },
        ]
      : []),
    { id: "today", label: "Go to Today", keys: ["G", "T"], run: () => go({ kind: "today" }) },
    { id: "inbox", label: "Go to Inbox", keys: ["G", "I"], run: () => go({ kind: "inbox" }) },
    { id: "upcoming", label: "Go to Upcoming", keys: ["G", "U"], run: () => go({ kind: "upcoming" }) },
    { id: "logbook", label: "Go to Logbook", keys: ["G", "L"], run: () => go({ kind: "logbook" }) },
    { id: "calendar", label: "Go to Calendar", keys: ["G", "C"], run: () => go({ kind: "calendar" }) },
    { id: "list", label: "New list", run: () => go({ kind: "list", id: store.addList("New list") }) },
    ...(phone ? [] : [{ id: "sidebar", label: collapsed ? "Show sidebar" : "Hide sidebar", run: () => setCollapsed((c) => !c) }]),
    { id: "settings", label: "Account & settings", keys: ["Ctrl", ","], run: onSettings },
    { id: "keys", label: "Keyboard shortcuts", keys: ["?"], run: () => setHelp(true) },
  ];
  const paletteEl = palette && (
    <Palette
      tasks={store.tasks}
      lists={lists}
      tags={c.tags}
      today={day}
      commands={commands}
      onTask={(t) => {
        go(t.data.list ? { kind: "list", id: t.data.list } : { kind: "inbox" });
        setSelected(t.id);
        setOpen(t.id);
        setDetailFocus(null);
      }}
      onList={(id) => go(id ? { kind: "list", id } : { kind: "inbox" })}
      onTag={(name) => go({ kind: "tag", name })}
      onClose={() => setPalette(false)}
    />
  );
  const helpEl = help && <Shortcuts onClose={() => setHelp(false)} />;

  const quickAdd = quick && <QuickAdd defaults={quick} today={day} lists={lists} sentence={prefs.sentence} onAdd={(t) => store.addTask(withRemind(t))} onClose={() => setQuick(null)} />;

  if (phone && detail) {
    return (
      <div className="flex h-dvh flex-col bg-paper">
        {detail}
        {datePicker}
        {extraEl}
        {toast}
      </div>
    );
  }

  if (phone) {
    const tab = view.kind === "list" || view.kind === "tag" ? "lists" : view.kind;
    return (
      <div className="flex h-dvh flex-col bg-paper">
        <header className="safe-top flex flex-none items-center gap-2.5 px-4 pb-1 pt-3">
          {view.kind === "list" || view.kind === "tag" ? (
            <button type="button" onClick={() => go({ kind: "lists" })} className="-ml-2 flex h-11 items-center gap-1.5 px-2 text-[15px]">
              <Back /> Lists
            </button>
          ) : (
            <>
              <Mark size={18} />
              <span className="text-[14px] font-semibold">prefill tasks</span>
            </>
          )}
          <button type="button" aria-label="Account and settings" onClick={onSettings} className="ml-auto grid size-11 place-items-center">
            <Menu />
          </button>
          <button type="button" aria-label="Search" onClick={() => setPalette(true)} className="-mr-2 grid size-11 place-items-center">
            <Search />
          </button>
        </header>
        <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4 pt-1">{body}</main>
        <div className="flex-none px-4 pb-2.5 pt-1.5">
          <button type="button" onClick={openQuick} className="hard-shadow flex min-h-12 w-full items-center gap-2.5 border border-ink bg-card px-3.5 text-[15px] text-muted">
            <svg width="14" height="14" viewBox="0 0 7 7" shapeRendering="crispEdges" aria-hidden>
              <path d="M3 0h1v7H3zM0 3h7v1H0z" fill="var(--color-ink)" />
            </svg>
            {view.kind === "list" && current ? `Add to ${current.data.name}` : "New task"}
          </button>
          <div className="mt-1.5">
            <SyncLine save={store.save} />
          </div>
        </div>
        <PhoneTabs tab={tab} go={go} />
        {quickAdd}
        {datePicker}
        {extraEl}
        {paletteEl}
        {toast}
      </div>
    );
  }

  return (
    <div className="flex h-dvh bg-paper">
      {!collapsed && <div className="w-[232px] flex-none lg:w-[264px]">{sidebar}</div>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[52px] flex-none flex-wrap items-center gap-3 border-b border-hair px-7 py-2 max-lg:px-5">
          {collapsed && (
            <button type="button" aria-label="Show sidebar" onClick={() => setCollapsed(false)} className="-ml-2 grid size-8 place-items-center text-muted hover:text-ink">
              <Collapse />
            </button>
          )}
          <span className="text-[14px] font-semibold">{title}</span>
          <span className="font-mono text-[12px] text-muted">{shortDate(day)}</span>
          <div className="ml-auto flex flex-wrap gap-2.5">
            <button type="button" className="nbtn" onClick={() => setPalette(true)}>
              Search <span className="kbd">Ctrl K</span>
            </button>
            <button type="button" className="nbtn solid" onClick={openQuick}>
              New task <span className="kbd">C</span>
            </button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className={`mx-auto flex w-full flex-col gap-8 px-10 pb-14 pt-9 max-lg:px-6 ${wide ? "max-w-none" : "max-w-[880px]"}`}>{body}</div>
        </main>
      </div>
      {detail}
      {quickAdd}
      {datePicker}
        {extraEl}
      {paletteEl}
      {helpEl}
      {toast}
    </div>
  );
}

function PhoneTabs({ tab, go }: { tab: string; go: (v: View) => void }) {
  const tabs = [
    { id: "inbox", label: "Inbox", icon: "h-3 w-4 border-2 border-current" },
    { id: "today", label: "Today", icon: "size-4 border-2 border-current" },
    { id: "upcoming", label: "Upcoming", icon: "size-4 border-2 border-current [background:radial-gradient(currentColor_.8px,transparent_1px)_0_0/4px_4px]" },
    { id: "lists", label: "Lists", icon: "size-4 border-2 border-t-[5px] border-current" },
  ] as const;
  return (
    <nav aria-label="Views" className="safe-bottom flex flex-none border-t border-hair bg-side">
      {tabs.map((t) => {
        const on = t.id === tab;
        return (
          <button
            key={t.id}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => go({ kind: t.id })}
            className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 font-mono text-[11px] ${on ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--color-ink)]" : "text-muted"}`}
          >
            <span aria-hidden className={`${t.icon} ${on ? "bg-ink" : ""}`} />
            {t.label}
          </button>
        );
      })}
    </nav>
  );
}

function ListMenu({ name, onRename, onDelete }: { name: string; onRename: (name: string) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [value, setValue] = useState(name);
  const [confirm, setConfirm] = useState(false);
  if (renaming) {
    const done = () => {
      if (value.trim() && value.trim() !== name) onRename(value.trim());
      setRenaming(false);
      setOpen(false);
    };
    return (
      <input
        autoFocus
        aria-label="List name"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") done();
          if (e.key === "Escape") (setValue(name), setRenaming(false));
        }}
        className="h-9 border-b border-ink bg-transparent text-[15px] outline-none"
      />
    );
  }
  return (
    <div className="relative">
      <button type="button" aria-label="List options" aria-expanded={open} onClick={() => (setOpen((v) => !v), setConfirm(false))} className="grid size-9 place-items-center hover:bg-hair">
        <Menu />
      </button>
      {open && (
        <div role="menu" className="hard-shadow-sm absolute right-0 top-10 z-20 w-56 border border-ink bg-card py-1 text-[14px]">
          <button type="button" role="menuitem" onClick={() => (setValue(name), setRenaming(true))} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
            Rename list
          </button>
          {confirm ? (
            <button type="button" role="menuitem" onClick={onDelete} className="block w-full bg-ink px-3.5 py-2 text-left text-paper">
              Delete list, tasks go to Inbox
            </button>
          ) : (
            <button type="button" role="menuitem" onClick={() => setConfirm(true)} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
              Delete list…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
