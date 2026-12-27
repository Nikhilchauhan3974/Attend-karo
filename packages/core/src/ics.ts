// .ics (Google Calendar) exporter for the KL timetable.
import { DAYS, TimetableEntry } from './types.js';

export interface IcsOptions {
  courseFilter?: string[]; // course codes to include; omit = all
  startDate?: string; // YYYY-MM-DD, first week start (Monday)
  weeksRecurring?: number; // how many weeks to schedule (default 15)
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Convert "09:00" -> "090000" (ICS UTC/LOCAL time). */
function toIcsTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  return `${pad(h)}${pad(m)}00`;
}

function escapeText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

export function timetablesToIcs(
  entries: TimetableEntry[],
  opts: IcsOptions = {}
): string {
  const weeks = opts.weeksRecurring ?? 15;
  const start = opts.startDate ?? mondayOfCurrentWeek();
  const filter = opts.courseFilter;

  const dayToNum: Record<string, number> = {
    Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6, Sat: 7,
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Attend Kro//KL Timetable//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  const include = (e: TimetableEntry) =>
    !filter || filter.length === 0 || filter.includes(e.courseCode);

  // Group by day so events are sorted.
  const byDay = new Map<string, TimetableEntry[]>();
  for (const e of entries) {
    if (!include(e)) continue;
    const arr = byDay.get(e.day) ?? [];
    arr.push(e);
    byDay.set(e.day, arr);
  }

  for (const day of DAYS) {
    const dayEntries = byDay.get(day) ?? [];
    for (const e of dayEntries) {
      const dt = computeDateForWeekday(start, dayToNum[day]);
      const dtStart = `${dt}T${toIcsTime(e.start)}:00`;
      const dtEnd = `${dt}T${toIcsTime(e.end)}:00`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${e.courseCode}-${day}-${e.start}-attkro@kl.edu`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${day.toUpperCase()};COUNT=${weeks}`,
        `SUMMARY:${escapeText(`${e.courseName} [${e.type}]`)}`,
        `LOCATION:${escapeText(`Room ${e.roomNo}, KL University`)}`,
        `DESCRIPTION:${escapeText(
          `${e.courseCode} · ${e.type} · Faculty: ${e.faculty}`
        )}`,
        'END:VEVENT'
      );
    }
  }

  lines.push('END:VCALENDAR');
  // ICS requires CRLF line endings.
  return lines.join('\r\n') + '\r\n';
}

/** Monday of the current week (local), as YYYY-MM-DD. */
function mondayOfCurrentWeek(): string {
  const now = new Date();
  const dayNum = (now.getDay() + 6) % 7; // Mon=0
  const mon = new Date(now);
  mon.setDate(now.getDate() - dayNum);
  return `${mon.getFullYear()}-${pad(mon.getMonth() + 1)}-${pad(
    mon.getDate()
  )}`;
}

/** Given a YYYY-MM-DD start date, return the YYYYMMDD of the requested weekday (1-7 Sun-Sat) of that same week. */
function computeDateForWeekday(startYyyymmdd: string, weekdayNum: number): string {
  const [y, m, d] = startYyyymmdd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const cur = date.getUTCDay(); // 0 Sun
  const target = (weekdayNum - 1 + 7) % 7; // our weekdayNum: 1=Sun..7=Sat -> 0=Sun
  date.setUTCDate(date.getUTCDate() - cur + target);
  const yy = date.getUTCFullYear();
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  return `${yy}${mm}${dd}`;
}
