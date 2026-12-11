/** Parsing and printing of times. Telegram uses Unix seconds; output uses the computer's local time zone. */

const UNIT_SECONDS: Record<string, number> = {
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  d: 86400,
  day: 86400,
  days: 86400,
  w: 604800,
  week: 604800,
  weeks: 604800,
};

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Accepts "24h", "3d", "90m", "1w", "today", "yesterday", "now", an ISO date ("2026-12-10"),
 * an ISO date-time ("2026-12-10T14:30", with or without a zone) or Unix seconds.
 * Returns Unix seconds. Throws on anything else.
 */
export function parseTime(input: string, nowMs: number = Date.now()): number {
  const s = input.trim().toLowerCase();
  if (!s) throw new Error("Empty time value.");
  if (s === "now") return Math.floor(nowMs / 1000);
  if (s === "today") return Math.floor(startOfLocalDay(nowMs) / 1000);
  if (s === "yesterday") {
    const d = new Date(startOfLocalDay(nowMs));
    d.setDate(d.getDate() - 1);
    return Math.floor(d.getTime() / 1000);
  }
  const rel = s.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)(?:\s+ago)?$/);
  if (rel && UNIT_SECONDS[rel[2]!]) {
    return Math.floor(nowMs / 1000 - Number.parseFloat(rel[1]!) * UNIT_SECONDS[rel[2]!]!);
  }
  if (/^\d{9,11}$/.test(s)) return Number.parseInt(s, 10);
  const dateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    if (Number.isNaN(d.getTime())) throw new Error(`Invalid date "${input}".`);
    return Math.floor(d.getTime() / 1000);
  }
  if (/^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}/.test(s)) {
    const ms = Date.parse(input.trim().replace(" ", "T"));
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  throw new Error(
    `Could not read the time "${input}". Use e.g. "24h", "3d", "today", "yesterday", "2026-12-10" or "2026-12-10T14:30".`,
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
}

/** "UTC+01:00" for the computer's offset at the given time. */
export function utcOffset(unix: number = Math.floor(Date.now() / 1000)): string {
  const minutes = -new Date(unix * 1000).getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function fmtDate(unix: number): string {
  const d = new Date(unix * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtDayHeader(unix: number): string {
  const d = new Date(unix * 1000);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
  return `${day} ${fmtDate(unix)}`;
}

export function fmtClock(unix: number): string {
  const d = new Date(unix * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDateTime(unix: number): string {
  return `${fmtDate(unix)} ${fmtClock(unix)}`;
}

/** Parses "8h", "2d", "forever", "off" for muting. Returns seconds, Infinity for forever, 0 for off. */
export function parseDuration(input: string): number {
  const s = input.trim().toLowerCase();
  if (s === "forever" || s === "always") return Number.POSITIVE_INFINITY;
  if (s === "off" || s === "unmute" || s === "0") return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)$/);
  if (m && UNIT_SECONDS[m[2]!]) return Math.round(Number.parseFloat(m[1]!) * UNIT_SECONDS[m[2]!]!);
  throw new Error(`Could not read the duration "${input}". Use e.g. "8h", "3d", "1w", "forever" or "off".`);
}
