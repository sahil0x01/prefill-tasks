/** Days are local calendar days, kept as "YYYY-MM-DD" so they mean the same day on every device. */

const pad = (n: number) => String(n).padStart(2, "0");

export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDay(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key: string, n: number): string {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
let weekStart = 1;
/** 1 for weeks that start on Monday, 0 for Sunday. Set from settings. */
export function setWeekStart(n: number) {
  weekStart = n === 0 ? 0 : 1;
}
export function getWeekStart(): number {
  return weekStart;
}
/** The first day of the week that holds `key`. */
export function startOfWeek(key: string): string {
  return addDays(key, -((parseDay(key).getDay() - weekStart + 7) % 7));
}
/** One-letter weekday heads in the order the week starts. */
export function weekdayLetters(): string[] {
  const all = ["S", "M", "T", "W", "T", "F", "S"];
  return [...all.slice(weekStart), ...all.slice(0, weekStart)];
}

/** "10 min", "2h", "1h 30m": an estimate or a total of them. */
export function durationLabel(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Fri 11 Dec" */
export function shortDate(key: string): string {
  const d = parseDay(key);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
}

/** "Friday, 11 December" */
export function longDate(key: string): string {
  const d = parseDay(key);
  return `${WEEKDAY_LONG[d.getDay()]}, ${d.getDate()} ${MONTH_LONG[d.getMonth()]}`;
}

/** How a due day reads on a row: "Today", "Tomorrow", "Wed" within the week either way, else "Dec 19". */
export function dueLabel(due: string, today: string): string {
  const n = daysBetween(today, due);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  const d = parseDay(due);
  if (n > 1 && n < 7) return WEEKDAY[d.getDay()];
  if (n < -1 && n > -7) return WEEKDAY[d.getDay()];
  const label = `${MONTH[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === parseDay(today).getFullYear() ? label : `${label} ${d.getFullYear()}`;
}

/** "18:00" -> "6 PM", "11:30" -> "11:30 AM", in the person's own clock where it is 24-hour. */
export function timeLabel(time: string, h24 = uses24h()): string {
  const [h, m] = time.split(":").map(Number);
  if (h24) return `${pad(h)}:${pad(m)}`;
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${pad(m)} ${suffix}` : `${h12} ${suffix}`;
}

let clock: boolean | undefined;
/** The clock chosen in settings; "auto" goes back to the device's own. */
export function setClock(c: "auto" | "12" | "24") {
  clock = c === "auto" ? undefined : c === "24";
}
export function uses24h(): boolean {
  if (clock === undefined) {
    try {
      clock = !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
    } catch {
      clock = false;
    }
  }
  return clock;
}

export function sameDay(ms: number, key: string): boolean {
  return dayKey(new Date(ms)) === key;
}
