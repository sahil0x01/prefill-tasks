import { useEffect } from "react";
import { Close } from "./pixels";

export const GROUPS: [string, [string[], string][]][] = [
  [
    "Anywhere",
    [
      [["Ctrl", "K"], "Search and commands"],
      [["C"], "New task"],
      [["Shift", "C"], "New task in this list"],
      [["G", "T"], "Today"],
      [["G", "I"], "Inbox"],
      [["G", "U"], "Upcoming"],
      [["G", "L"], "Logbook"],
      [["G", "C"], "Calendar"],
      [["Ctrl", ","], "Account & settings"],
      [["?"], "These shortcuts"],
    ],
  ],
  [
    "On the selected task",
    [
      [["J", "K"], "Move down and up"],
      [["X"], "Complete (or Space)"],
      [["Z"], "Undo completing"],
      [["Enter"], "Open details"],
      [["D"], "Date"],
      [["R"], "Repeat"],
      [["B"], "Reminder"],
      [["M"], "Move to list"],
      [["T"], "Add tag"],
      [["E"], "Estimate"],
      [["O"], "Remind at a place"],
      [["N"], "Link a Notes page"],
      [["F"], "Attach a file"],
      [["0", "3"], "Priority, none to high"],
      [["Del"], "Delete"],
    ],
  ],
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-8 pt-[10vh]">
      <button type="button" aria-label="Close" tabIndex={-1} className="scrim absolute inset-0 cursor-default" onClick={onClose} />
      <div role="dialog" aria-modal aria-label="Keyboard shortcuts" className="enter relative w-full max-w-[640px] [filter:drop-shadow(4px_4px_0_var(--color-ink))]">
        <div className="dialog-notch border border-ink bg-card">
          <div className="flex items-center border-b border-hair px-5 py-3">
            <h2 className="text-[15px] font-semibold">Keyboard shortcuts</h2>
            <button type="button" aria-label="Close" onClick={onClose} className="ml-auto grid size-8 place-items-center">
              <Close />
            </button>
          </div>
          <ShortcutGrid />
        </div>
      </div>
    </div>
  );
}

/** Every key, in two columns; also shown in settings. */
export function ShortcutGrid() {
  return (
          <div className="grid grid-cols-2 gap-6 px-5 py-4 max-sm:grid-cols-1">
            {GROUPS.map(([title, keys]) => (
              <section key={title}>
                <h3 className="mb-2 font-mono text-[12px] text-muted">{title}</h3>
                <dl className="flex flex-col gap-1.5 text-[13.5px]">
                  {keys.map(([k, label]) => (
                    <div key={label} className="flex items-center gap-3">
                      <dt className="flex w-[84px] flex-none gap-1">
                        {k.map((x) => (
                          <span key={x} className="kbd">
                            {x}
                          </span>
                        ))}
                      </dt>
                      <dd>{label}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
  );
}
