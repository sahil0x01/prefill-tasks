/**
 * Dates and repeats in words. `parseWhen("fri 6pm", today)` reads a day and a time out of
 * what someone typed; `nextDue` works out when a repeating task comes back.
 */
import { addDays, parseDay, dayKey } from "./dates.ts";
import type { Repeat } from "./types.ts";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const dayIndex = (w: string) => DAYS.findIndex((d) => w.length >= 2 && d.startsWith(w) && (w.length >= 3 || w === "tu" || w === "th" || w === "sa" || w === "su"));
const monthIndex = (w: string) => MONTHS.findIndex((m) => w.length >= 3 && m.startsWith(w));
const pad = (n: number) => String(n).padStart(2, "0");

export type When = { due: string | null; time: string | null };

/** A time in words: "6pm", "6:30 pm", "18:00", "noon". Null when it isn't one. */
export function parseTime(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (t === "noon" || t === "midday") return "12:00";
  if (t === "midnight") return "00:00";
  const m = /^(\d{1,2})(?::|\.|h)?(\d{2})?(am|pm|a|p)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const suffix = m[3]?.[0];
  if (!suffix && !m[2] && h <= 12) return null; // a bare "6" is a day of the month, not a time
  if (min > 59) return null;
  if (suffix) {
    if (h < 1 || h > 12) return null;
    if (suffix === "p" && h < 12) h += 12;
    if (suffix === "a" && h === 12) h = 0;
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(min)}`;
}

/** The next date with that day and month on or after today. */
function nextDate(month: number, date: number, today: string): string | null {
  const t = parseDay(today);
  for (const year of [t.getFullYear(), t.getFullYear() + 1]) {
    const d = new Date(year, month, date);
    if (d.getMonth() !== month) return null;
    const key = dayKey(d);
    if (key >= today) return key;
  }
  return null;
}

/**
 * Reads a whole phrase as a day and maybe a time. Returns null if any word isn't understood,
 * so "fri 6pm" works but "fri with Sam" doesn't (quick add takes words off the end itself).
 */
export function parseWhen(text: string, today: string): When | null {
  const words = text.trim().toLowerCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let due: string | null = null;
  let time: string | null = null;
  let i = 0;
  const take = (n = 1) => (i += n);
  while (i < words.length) {
    const w = words[i];
    const next = words[i + 1];
    if (w === "at" || w === "on" || w === "by") {
      take();
      continue;
    }
    if (due === null) {
      if (w === "today" || w === "tod" || w === "tonight") {
        due = today;
        if (w === "tonight" && time === null) time = "20:00";
        take();
        continue;
      }
      if (w === "tomorrow" || w === "tmr" || w === "tom" || w === "tmrw") {
        due = addDays(today, 1);
        take();
        continue;
      }
      if (w === "next" && next === "week") {
        due = addDays(today, 7 - ((parseDay(today).getDay() + 6) % 7));
        take(2);
        continue;
      }
      if (w === "in" && next && /^\d+$/.test(next) && /^(day|days|week|weeks|d|w)$/.test(words[i + 2] ?? "")) {
        const n = Number(next) * (words[i + 2]!.startsWith("w") ? 7 : 1);
        due = addDays(today, n);
        take(3);
        continue;
      }
      const nextDay = w === "next" && next ? dayIndex(next) : -1;
      const wd = nextDay >= 0 ? nextDay : dayIndex(w);
      if (wd >= 0) {
        const diff = (wd - parseDay(today).getDay() + 7) % 7 || 7;
        due = addDays(today, nextDay >= 0 && diff < 7 ? diff + 7 : diff);
        take(nextDay >= 0 ? 2 : 1);
        continue;
      }
      // "dec 18", "18 dec", "december 18th"
      const mi = monthIndex(w);
      const num = (s?: string) => (s && /^\d{1,2}(st|nd|rd|th)?$/.test(s) ? parseInt(s, 10) : null);
      if (mi >= 0 && num(next) !== null) {
        due = nextDate(mi, num(next)!, today);
        if (!due) return null;
        take(2);
        continue;
      }
      if (num(w) !== null && next && monthIndex(next) >= 0) {
        due = nextDate(monthIndex(next), num(w)!, today);
        if (!due) return null;
        take(2);
        continue;
      }
      // "2026-12-18", "18/12", "12/18" (day first unless that can't be)
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w);
      if (iso) {
        due = w;
        take();
        continue;
      }
      const slash = /^(\d{1,2})\/(\d{1,2})$/.exec(w);
      if (slash) {
        let [a, b] = [Number(slash[1]), Number(slash[2])];
        if (b > 12) [a, b] = [b, a];
        due = nextDate(b - 1, a, today);
        if (!due) return null;
        take();
        continue;
      }
    }
    if (time === null) {
      // "6 pm" as two words
      const joined = next && /^(am|pm|a\.m\.|p\.m\.)$/.test(next) ? parseTime(w + next.replace(/\./g, "")) : null;
      if (joined) {
        time = joined;
        take(2);
        continue;
      }
      const t = parseTime(w);
      if (t) {
        time = t;
        take();
        continue;
      }
    }
    return null;
  }
  if (due === null && time === null) return null;
  // A time alone means today, or tomorrow once that time has passed is the caller's call: keep today.
  return { due: due ?? today, time };
}

/** When a repeating task comes back, counted from its due day (or today when it had none). */
export function nextDue(from: string, r: Repeat): string {
  const d = parseDay(from);
  const n = Math.max(1, Math.floor(r.every));
  if (r.unit === "day") {
    if (r.weekdays) {
      let key = addDays(from, 1);
      while ([0, 6].includes(parseDay(key).getDay())) key = addDays(key, 1);
      return key;
    }
    return addDays(from, n);
  }
  if (r.unit === "week") return addDays(from, 7 * n);
  const months = r.unit === "month" ? n : 12 * n;
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return dayKey(new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last)));
}

const UNIT: Record<Repeat["unit"], string> = { day: "day", week: "week", month: "month", year: "year" };

export function repeatLabel(r: Repeat | null, due: string | null): string {
  if (!r) return "Never";
  if (r.unit === "day" && r.weekdays) return "Weekdays";
  if (r.every === 1) {
    if (r.unit === "week" && due) return `Weekly on ${DAYS[parseDay(due).getDay()].replace(/^./, (c) => c.toUpperCase())}`;
    return { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[r.unit];
  }
  return `Every ${r.every} ${UNIT[r.unit]}s`;
}

export function remindLabel(m: number | null, time: string | null): string {
  if (m === null) return "None";
  if (m === 0) return time ? "At the time" : "At 9 AM";
  if (m < 60) return `${m} min before`;
  if (m < 1440) return `${m / 60} hour${m === 60 ? "" : "s"} before`;
  return `${m / 1440} day${m === 1440 ? "" : "s"} before`;
}

export type RemindOptions = { dateOnlyTime?: string | null; quiet?: { on: boolean; from: string; to: string } };

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/**
 * When the reminder fires, in ms. A task with no time is reminded at `dateOnlyTime` (9:00 unless
 * set; null means not at all). A time inside quiet hours waits until they end.
 */
export function remindAt(due: string | null, time: string | null, m: number | null, o: RemindOptions = {}): number | null {
  if (!due || m === null) return null;
  const at = time ?? (o.dateOnlyTime === undefined ? "09:00" : o.dateOnlyTime);
  if (at === null) return null;
  const [h, min] = at.split(":").map(Number);
  const d = parseDay(due);
  d.setHours(h, min, 0, 0);
  const fire = new Date(d.getTime() - m * 60_000);
  const q = o.quiet;
  if (q?.on && q.from !== q.to) {
    const now = fire.getHours() * 60 + fire.getMinutes();
    const from = mins(q.from);
    const to = mins(q.to);
    const inside = from < to ? now >= from && now < to : now >= from || now < to;
    if (inside) {
      const end = new Date(fire);
      end.setHours(Math.floor(to / 60), to % 60, 0, 0);
      if (end <= fire) end.setDate(end.getDate() + 1);
      return end.getTime();
    }
  }
  return fire.getTime();
}
