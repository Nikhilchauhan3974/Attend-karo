// HTML parsers for the 5 KL ERP (Yii PHP) routes.
// Parsers receive a DOM document (browser `document` or JSDOM instance)
// so the same code runs in the web app, the extension, and Node.
import {
  CourseAttendance,
  Day,
  SeatingPlan,
  StudentIdentity,
  ResultRow,
  CgpaSummary,
  TimetableEntry,
  ClassType,
} from './types.js';

type Dom = Document;

const DAY_MAP: Record<string, Day> = {
  MONDAY: 'Mon', MON: 'Mon',
  TUESDAY: 'Tue', TUE: 'Tue',
  WEDNESDAY: 'Wed', WED: 'Wed',
  THURSDAY: 'Thu', THU: 'Thu',
  FRIDAY: 'Fri', FRI: 'Fri',
  SATURDAY: 'Sat', SAT: 'Sat',
  SUNDAY: 'Sun', SUN: 'Sun',
};

const CLASS_TYPE_MAP: Record<string, ClassType> = {
  LECTURE: 'L', L: 'L',
  TUTORIAL: 'T', T: 'T',
  PRACTICAL: 'P', LAB: 'P', P: 'P',
  SKILL: 'S', S: 'S',
};

function dayFrom(s: string): Day | null {
  const key = (s || '').trim().toUpperCase().replace(/\s+/g, '');
  if (key in DAY_MAP) return DAY_MAP[key];
  // "Monday AM" style
  const head = key.slice(0, 3);
  if (head in DAY_MAP) return DAY_MAP[head];
  return null;
}

function typeFrom(s: string): ClassType {
  const key = (s || '').trim().toUpperCase().replace(/\s+/g, '');
  return CLASS_TYPE_MAP[key] ?? 'L';
}

/**
 * 1) Identity / Home — index.php?r=site%2Findexindi
 * Yii layouts typically put the logged-in user's info in a welcome label,
 * e.g. "Welcome <b>ABC1234</b>" or table cells "University Id / Name".
 */
export function parseIdentity(doc: Dom, pageUrl?: string): StudentIdentity {
  const text = doc.body ? (doc.body.textContent || '') : '';

  // Avatar: look for the user's <img> in the header area.
  let avatarUrl = '';
  const imgs = doc.querySelectorAll('img');
  for (const img of imgs) {
    const src = img.getAttribute('src') || '';
    if (/avatar|photo|profile|user/i.test(src)) {
      avatarUrl = src;
      break;
    }
  }

  // University ID: try the "University Id" label pattern first.
  let universityId = '';
  const labels = doc.querySelectorAll('label, td, th, span, div, a');
  for (const el of labels) {
    const t = (el.textContent || '').trim();
    const m = t.match(/^University\s*(?:Id|ID|ID\s*No\.)?\s*[:\s]?\s*([A-Z0-9\-]+)$/i)
      || t.match(/University\s*Id\s*[:\s]+([A-Z0-9\-]+)/i);
    if (m) {
      universityId = m[1];
      break;
    }
    // A header link showing just the roll number is a common Yii ERP pattern.
    const roll = t.match(/^(?:[A-Z]{1,4})\d{4,8}(?:\/\d+)?$/);
    if (roll && /univ|id|welcome/i.test((el.previousElementSibling?.textContent || '').slice(0, 40))) {
      universityId = roll[0];
      break;
    }
  }
  if (!universityId) {
    // Fall back to any welcome text on the page.
    const wm = text.match(/Welcome[,\s]*([A-Za-z0-9\/\- ]{3,60})/i);
    if (wm) universityId = wm[1].trim();
  }

  let name = '';
  const nm = text.match(/Student\s*Name\s*[:\s]+([A-Za-z .]{3,60})/i)
    || text.match(/Welcome[,\s]*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
  if (nm) name = nm[1].trim();

  return {
    universityId,
    name,
    avatarUrl: resolveUrl(doc, avatarUrl, pageUrl),
  };
}

function resolveUrl(doc: Dom, url: string, pageUrl?: string): string {
  if (!url) return '';
  try {
    if (url.startsWith('http')) return url;
    const base = pageUrl || (doc as unknown as { documentURI?: string }).documentURI || 'https://newerp.kluniversity.in';
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

/**
 * 2) Attendance Register —
 * index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput
 *
 * KL ERP renders one section per course: course header row, then per-class
 * rows. Each row has Day, Date, Class type, Present/Absent or an "A"/"P"
 * marker. We aggregate attended/conducted counts per course × class type.
 */
export function parseAttendanceRegister(doc: Dom): CourseAttendance[] {
  const courses: CourseAttendance[] = [];
  const tables = Array.from(doc.querySelectorAll('table'));

  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll('tr'));
    let current: CourseAttendance | null = null;

    for (const row of rows) {
      const cells = Array.from(row.cells);
      const rowText = (row.textContent || '').trim().toUpperCase();

      // Course header row: contains a course code like "CS201" + a name.
      const codeMatch = rowText.match(/([A-Z]{2,3}\s?C\s?\d{2,4}|[A-Z]{2,3}\d{2,4})/);
      if (codeMatch && rowText.length < 120) {
        current = {
          courseCode: codeMatch[1].replace(/\s+/g, ''),
          courseName: (row.textContent || '').trim().replace(codeMatch[1], '').replace(/\s{2,}/g, ' ').trim(),
          L: { attended: 0, conducted: 0 },
          T: { attended: 0, conducted: 0 },
          P: { attended: 0, conducted: 0 },
          S: { attended: 0, conducted: 0 },
        };
        courses.push(current);
        continue;
      }
      if (!current) continue;

      // Data row: detect class type by scanning cells.
      let type: ClassType | null = null;
      for (const cell of cells) {
        const ct = typeFrom(cell.textContent || '');
        const t = (cell.textContent || '').trim().toUpperCase();
        if (['LECTURE', 'L', 'TUTORIAL', 'T', 'PRACTICAL', 'LAB', 'P', 'SKILL', 'S'].includes(t)) {
          type = ct;
          break;
        }
      }

      // Presence marker: P/Present/Attended vs A/Absent.
      let present: boolean | null = null;
      const joined = rowText;
      if (/PRESEN|ATTENDED|^P$|\bP\b/.test(joined)) present = true;
      else if (/ABSEN|^A\b|\bA\b/.test(joined)) present = false;

      if (type !== null && present !== null) {
        const bucket = current[type];
        bucket.conducted += 1;
        if (present) bucket.attended += 1;
      }
    }
  }

  // Deduplicate course codes (ERP sometimes repeats headers), keep max counts.
  const merged = new Map<string, CourseAttendance>();
  for (const c of courses) {
    const prev = merged.get(c.courseCode);
    if (!prev) {
      merged.set(c.courseCode, c);
      continue;
    }
    (['L', 'T', 'P', 'S'] as ClassType[]).forEach((k) => {
      prev[k].attended += c[k].attended;
      prev[k].conducted += c[k].conducted;
    });
  }
  return Array.from(merged.values());
}

/**
 * 3) Student Timetable —
 * index.php?r=timetables%2Funiversitymasteracademictimetableview%2Findexstudentindisearch
 *
 * Standard day×slot grid table. Header row = days, first column = periods.
 */
export function parseStudentTimetable(doc: Dom): TimetableEntry[] {
  const entries: TimetableEntry[] = [];
  const tables = Array.from(doc.querySelectorAll('table'));

  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll('tr'));
    if (rows.length < 2) continue;

    const headerCells = Array.from(rows[0].cells);
    const days: (Day | null)[] = headerCells.map((c) =>
      dayFrom(c.textContent || '')
    );
    if (days.every((d) => d === null)) continue; // not a timetable

    for (let r = 1; r < rows.length; r++) {
      const tr = rows[r];
      const cells = Array.from(tr.cells);
      // Period cell: e.g. "Period 1", "P1", or "09:00 - 09:50".
      const periodText = (cells[0]?.textContent || '').trim();
      const timeMatch = periodText.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
      if (!timeMatch) continue;
      const start = normalizeTime(timeMatch[1]);
      const end = normalizeTime(timeMatch[2]);

      for (let c = 1; c < cells.length; c++) {
        const day = days[c];
        if (!day) continue;
        const entry = parseTimetableCell(cells[c], day, start, end);
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

function parseTimetableCell(
  cell: Element,
  day: Day,
  start: string,
  end: string
): TimetableEntry | null {
  const inner = (cell.textContent || '').trim().replace(/\s{2,}/g, ' ');
  if (!inner || /holiday|break|lunch|free/i.test(inner) && inner.length < 12) return null;

  const lines = inner
    .split(/\n|<br/i)
    .map((l) => (l || '').trim())
    .filter(Boolean);

  let courseCode = '';
  let courseName = '';
  let type: ClassType = 'L';
  let roomNo = '';
  let faculty = '';

  for (const line of lines) {
    const code = line.match(/\b([A-Z]{2,3}\s?C\s?\d{2,4}|[A-Z]{2,3}\d{2,4})\b/);
    if (code && !courseCode) {
      courseCode = code[1].replace(/\s+/g, '');
      continue;
    }
    const t = line.toUpperCase();
    if (['LECTURE', 'L', 'TUTORIAL', 'T', 'PRACTICAL', 'LAB', 'P', 'SKILL', 'S'].includes(t)) {
      type = typeFrom(line);
      continue;
    }
    const rm = line.match(/\b(room|rm)\.?\s*([A-Z0-9\-\/]+)/i);
    if (rm) {
      roomNo = rm[2].toUpperCase();
      continue;
    }
    const fm = line.match(/\b(fac|facult)\.?\s*(.+)$/i);
    if (fm) {
      faculty = (fm[2] || '').trim();
      continue;
    }
    if (!courseName && !courseCode) {
      courseName = line;
    } else if (courseCode && !courseName && !/^\d/.test(line)) {
      courseName = line;
    }
  }

  if (!courseCode && !courseName) return null;
  return { day, slot: `${start} - ${end}`, start, end, courseCode, courseName, type, roomNo, faculty };
}

function normalizeTime(t: string): string {
  const m = t.match(/(\d{1,2}):(\d{2})/);
  if (!m) return t;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/**
 * 4) Exam Seating Room —
 * index.php?r=examsection%2Fexam_invigilator_student_room_allotment_info%2Fstud_my_seating_plan
 */
export function parseSeatingPlan(doc: Dom): SeatingPlan[] {
  const plans: SeatingPlan[] = [];
  const tables = Array.from(doc.querySelectorAll('table'));

  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll('tr'));
    for (const row of rows) {
      const cells = Array.from(row.cells).map((c) =>
        (c.textContent || '').trim()
      );
      if (cells.length < 4) continue;
      const joined = cells.join(' | ').toUpperCase();
      if (!/(IN SEMESTER|END SEMESTER)/.test(joined)) continue;

      const refId = cells.find((c) => c) ?? '';
      const examType: SeatingPlan['examType'] =
        joined.includes('END SEMESTER') ? 'End Semester' : 'In Semester';
      const slot: SeatingPlan['examSlot'] =
        /MORN|(\bMN\b)|(\bAM\b).*?(?!\w)/.test(joined.replace(/END SEMESTER/g, '').replace(/IN SEMESTER/g, ''))
          ? /AM/i.test(joined) && !/MORNING|MN/.test(joined)
            ? 'am'
            : /MN|AFTERNOON/i.test(joined)
              ? 'mn'
              : 'am'
          : /AM/i.test(joined) ? 'am' : 'mn';

      const dateM = cells
        .join(' ')
        .match(/\b(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\b/);
      const examDate = dateM ? dateM[1] : '';

      const courseCode =
        joined.match(/\b([A-Z]{2,3}\s?C\s?\d{2,4}|[A-Z]{2,3}\d{2,4})\b/)?.[1].replace(/\s+/g, '') ?? '';
      const roomNo =
        joined.match(/\b(ROOM|RM)\.?\s*([A-Z0-9\-\/]+)/i)?.[2]?.toUpperCase() ??
        cells.find((c) => /^[A-Z]{1,4}[-]?\d{1,4}$/.test(c.toUpperCase()))?.toUpperCase() ??
        '';

      plans.push({ refId, examDate, examType, examSlot: slot, courseCode, roomNo });
    }
  }
  return plans;
}

/**
 * 5) My CGPA & Results —
 * index.php?r=studentinfo%2Fstudentendexamresult%2Fsearchgetmycgpa
 */
export function parseMyCgpa(doc: Dom): { summary: CgpaSummary; results: ResultRow[] } {
  const text = doc.body ? (doc.body.textContent || '') : '';
  const num = (re: RegExp): number => {
    const m = text.match(re);
    return m ? parseFloat(m[1]) || 0 : 0;
  };

  const registeredCredits = num(/Registered\s*Credits?\s*[:\s]+(\d+(?:\.\d+)?)/i);
  const declaredCredits = num(/Result\s*Declared\s*Credits?\s*[:\s]+(\d+(?:\.\d+)?)/i);
  const obtainedCredits = num(/Obtained\s*Credits?\s*[:\s]+(\d+(?:\.\d+)?)/i);
  const awaitingCredits = num(/(?:Result\s*)?Awaiting\s*Credits?\s*[:\s]+(\d+(?:\.\d+)?)/i);
  const cumulativeCredits = num(/Cumulative\s*Credits?\s*[:\s]+(\d+(?:\.\d+)?)/i) || registeredCredits;
  const cgpa = num(/(?:CGPA|Cumulative\s*GPA|CGPA\s*[:\s]+)\s*[:\s]*([0-9](?:\.\d{1,2})?)/i);

  const results: ResultRow[] = [];
  const tables = Array.from(doc.querySelectorAll('table'));
  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll('tr'));
    for (const row of rows) {
      const cells = Array.from(row.cells).map((c) => (c.textContent || '').trim());
      const joined = cells.join(' ').toUpperCase();
      if (!joined) continue;
      // Header row or summary row?
      if (/COURSE\s*CODE/.test(joined) && /GRADE/.test(joined)) continue;
      const codeM = joined.match(/\b([A-Z]{2,3}\s?C\s?\d{2,4}|[A-Z]{2,3}\d{2,4})\b/);
      if (!codeM) continue;

      const gradeM = joined.match(/\b([OABCDPF])(?:\b|\s|\/)/);
      const gpM = cells.find((c) => /^([0-9])\.[0-9]+$/.test(c)) || '';
      const creditsM = cells.find((c) => /^(\d{1,2})$/.test(c)) ?? '';
      const gp = parseFloat(gpM) || (gradeM ? GRADE_MAP[gradeM[1]] ?? 0 : 0);

      // Course name: the second cell usually.
      const codeRaw = codeM[1] ?? '';
      let courseName = '';
      const idx = cells.findIndex((c) => c.toUpperCase() === codeRaw.replace(/\s+/g, ''));
      if (idx >= 0 && idx + 1 < cells.length) courseName = cells[idx + 1];

      const regSemM = joined.match(/\b((O|E)VEN|ODD|SUMMER|TERM[ /]?\d)\s*(SEM(ESTER)?)?/i);
      const regYearM = cells.find((c) => /^\d{4}\s?[-\/]\s?\d{4}$/.test(c)) || '';

      results.push({
        courseCode: codeRaw.replace(/\s+/g, ''),
        courseName,
        grade: gradeM ? gradeM[1] : '',
        gradePoint: gp,
        credits: parseFloat(creditsM) || 0,
        promotion: /PROMOTED|PASSED/i.test(joined) ? 'Promoted' : 'Not Applicable',
        regAcademicYear: regYearM,
        regSem: regSemM ? regSemM[1] : '',
      });
    }
  }

  return {
    summary: {
      registeredCredits,
      declaredCredits,
      obtainedCredits,
      awaitingCredits,
      cumulativeCredits,
      cgpa,
    },
    results,
  };
}

const GRADE_MAP: Record<string, number> = { O: 10, A: 9, B: 8, C: 7, D: 6, P: 5, F: 0 };
