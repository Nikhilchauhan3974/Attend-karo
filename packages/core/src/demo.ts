// Realistic KL University Demo Mode dataset.
// 2026-2027 academic year · B.Tech CSE · Sem 3 (Odd Sem) primary demo.
import {
  CourseAttendance,
  Day,
  ErpSnapshot,
  ResultRow,
  SeatingPlan,
  StudentIdentity,
  TimetableEntry,
} from './types.js';

export const DEMO_IDENTITY: StudentIdentity = {
  universityId: 'KL2024CS0387',
  name: 'Rahul Kumar',
  avatarUrl: '',
};

function tt(
  day: Day, slot: string, start: string, end: string,
  courseCode: string, courseName: string,
  type: TimetableEntry['type'], roomNo: string, faculty: string
): TimetableEntry {
  return { day, slot, start, end, courseCode, courseName, type, roomNo, faculty };
}

export const DEMO_TIMETABLE: TimetableEntry[] = [
  // Monday
  tt('Mon', '09:00 - 09:50', '09:00', '09:50', 'CS302', 'Data Structures & Algorithms II', 'L', 'B-204', 'Prof. Meena S.'),
  tt('Mon', '09:50 - 10:40', '09:50', '10:40', 'MA301', 'Probability & Statistics', 'L', 'A-101', 'Dr. R. Nair'),
  tt('Mon', '10:55 - 12:25', '10:55', '12:25', 'CS302', 'Data Structures & Algorithms II', 'T', 'B-204', 'Asst. Prof. K. Iyer'),
  tt('Mon', '14:00 - 16:00', '14:00', '16:00', 'EV310', 'Environmental Studies', 'S', 'LH-002', 'Prof. T. Biju'),
  // Tuesday
  tt('Tue', '09:00 - 09:50', '09:00', '09:50', 'CS303', 'Discrete Mathematics', 'L', 'B-105', 'Dr. S. Rao'),
  tt('Tue', '09:50 - 10:40', '09:50', '10:40', 'CS304', 'Computer Organization', 'L', 'C-102', 'Prof. A. Menon'),
  tt('Tue', '14:00 - 16:00', '14:00', '16:00', 'CS303', 'Discrete Mathematics', 'T', 'B-105', 'Asst. Prof. L. Thomas'),
  // Wednesday
  tt('Wed', '09:00 - 09:50', '09:00', '09:50', 'MA301', 'Probability & Statistics', 'L', 'A-101', 'Dr. R. Nair'),
  tt('Wed', '09:50 - 10:40', '09:50', '10:40', 'EV310', 'Environmental Studies', 'S', 'LH-002', 'Prof. T. Biju'),
  tt('Wed', '10:55 - 12:25', '10:55', '12:25', 'CS304', 'Computer Organization', 'T', 'C-102', 'Asst. Prof. P. Das'),
  tt('Wed', '14:00 - 16:00', '14:00', '16:00', 'CS306', 'CSE Lab: System Programming', 'P', 'C-301', 'Asst. Prof. P. Das'),
  // Thursday
  tt('Thu', '09:00 - 09:50', '09:00', '09:50', 'CS302', 'Data Structures & Algorithms II', 'L', 'B-204', 'Prof. Meena S.'),
  tt('Thu', '09:50 - 10:40', '09:50', '10:40', 'CS303', 'Discrete Mathematics', 'L', 'B-105', 'Dr. S. Rao'),
  tt('Thu', '10:55 - 12:25', '10:55', '12:25', 'MA301', 'Probability & Statistics', 'T', 'A-101', 'Asst. Prof. V. Suresh'),
  // Friday
  tt('Fri', '09:00 - 09:50', '09:00', '09:50', 'CS304', 'Computer Organization', 'L', 'C-102', 'Prof. A. Menon'),
  tt('Fri', '09:50 - 10:40', '09:50', '10:40', 'CS305', 'Software Engineering', 'L', 'D-103', 'Prof. H. Wilson'),
  tt('Fri', '14:00 - 16:00', '14:00', '16:00', 'CS305', 'Software Engineering', 'P', 'D-202', 'Asst. Prof. N. Pillai'),
];

export const DEMO_ATTENDANCE: CourseAttendance[] = [
  {
    courseCode: 'CS302',
    courseName: 'Data Structures & Algorithms II',
    L: { attended: 12, conducted: 15 },
    T: { attended: 5, conducted: 7 },
    P: { attended: 0, conducted: 0 },
    S: { attended: 0, conducted: 0 },
  },
  {
    courseCode: 'CS303',
    courseName: 'Discrete Mathematics',
    L: { attended: 9, conducted: 15 },
    T: { attended: 6, conducted: 7 },
    P: { attended: 0, conducted: 0 },
    S: { attended: 0, conducted: 0 },
  },
  {
    courseCode: 'CS304',
    courseName: 'Computer Organization',
    L: { attended: 13, conducted: 15 },
    T: { attended: 4, conducted: 7 },
    P: { attended: 3, conducted: 5 },
    S: { attended: 0, conducted: 0 },
  },
  {
    courseCode: 'CS305',
    courseName: 'Software Engineering',
    L: { attended: 10, conducted: 14 },
    T: { attended: 0, conducted: 0 },
    P: { attended: 4, conducted: 5 },
    S: { attended: 0, conducted: 0 },
  },
  {
    courseCode: 'MA301',
    courseName: 'Probability & Statistics',
    L: { attended: 11, conducted: 15 },
    T: { attended: 5, conducted: 7 },
    P: { attended: 0, conducted: 0 },
    S: { attended: 0, conducted: 0 },
  },
  {
    courseCode: 'EV310',
    courseName: 'Environmental Studies',
    L: { attended: 0, conducted: 0 },
    T: { attended: 0, conducted: 0 },
    P: { attended: 0, conducted: 0 },
    S: { attended: 2, conducted: 3 },
  },
];

export const DEMO_SEATING: SeatingPlan[] = [
  { refId: 'SP-2027-014', examDate: '2027-01-18', examType: 'End Semester', examSlot: 'am', courseCode: 'CS302', roomNo: 'B-204' },
  { refId: 'SP-2027-015', examDate: '2027-01-20', examType: 'End Semester', examSlot: 'mn', courseCode: 'CS303', roomNo: 'A-101' },
  { refId: 'SP-2027-016', examDate: '2027-01-22', examType: 'End Semester', examSlot: 'am', courseCode: 'CS304', roomNo: 'C-102' },
  { refId: 'SP-2027-017', examDate: '2027-01-25', examType: 'End Semester', examSlot: 'mn', courseCode: 'MA301', roomNo: 'D-103' },
];

export const DEMO_RESULTS: ResultRow[] = [
  { courseCode: 'CS201', courseName: 'Data Structures & Algorithms I', grade: 'A', gradePoint: 9, credits: 4, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Odd Sem' },
  { courseCode: 'MA201', courseName: 'Linear Algebra', grade: 'O', gradePoint: 10, credits: 3, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Odd Sem' },
  { courseCode: 'CS203', courseName: 'Operating Systems', grade: 'B', gradePoint: 8, credits: 4, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Even Sem' },
  { courseCode: 'MA203', courseName: 'Calculus III', grade: 'A', gradePoint: 9, credits: 3, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Even Sem' },
  { courseCode: 'EV201', courseName: 'Safety & Health', grade: 'A', gradePoint: 9, credits: 2, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Even Sem' },
];

/**
 * Build a demo ErpSnapshot for the requested academic year + semester.
 * Odd Sem & Summer carry the rich dataset above; Even Sem / Term3 are
 * plausible variants so the demo is never empty.
 */
export function demoSnapshot(
  academicYear = '2026-2027',
  semester = 'Odd Sem'
): ErpSnapshot {
  const base: ErpSnapshot = {
    identity: DEMO_IDENTITY,
    academicYear,
    semester,
    attendance: DEMO_ATTENDANCE,
    timetable: DEMO_TIMETABLE,
    seating: DEMO_SEATING,
    results: DEMO_RESULTS,
    cgpa: {
      registeredCredits: 16,
      declaredCredits: 16,
      obtainedCredits: 16,
      awaitingCredits: 18,
      cumulativeCredits: 16,
      cgpa: 9.0,
    },
    syncedAt: new Date().toISOString(),
  };
  if (semester === 'Even Sem') {
    // Simulate fewer classes so far + pending end-sem results.
    base.attendance = DEMO_ATTENDANCE.map((c) => ({
      ...c,
      L: { attended: Math.ceil(c.L.attended * 0.6), conducted: 9 },
      T: { attended: Math.ceil(c.T.attended * 0.6), conducted: 4 },
      P: { attended: Math.ceil(c.P.attended * 0.6), conducted: 3 },
      S: { attended: c.S.attended, conducted: c.S.conducted },
    }));
    base.seating = base.seating.map((s, i): SeatingPlan => ({
      ...s,
      examDate: `2026-11-${(20 + i * 2).toString()}`,
      refId: `SP-2026-0${(50 + i).toString()}`,
    }));
  }
  if (semester === 'Summer Term' || semester === 'Term3') {
    base.attendance = base.attendance.slice(0, 3);
    base.timetable = base.timetable.filter(
      (t: TimetableEntry) => ['CS302', 'CS303', 'MA301'].includes(t.courseCode)
    );
    base.seating = base.seating.slice(0, 2);
  }
  return base;
}
