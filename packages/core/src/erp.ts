// KL ERP route constants — the 5 exact Yii PHP routes of newerp.kluniversity.in.
export const ERP_BASE = 'https://newerp.kluniversity.in';

export const ERP_ROUTES = {
  identity: `${ERP_BASE}/index.php?r=site%2Findexindi`,
  // Attendance Register — POST form with Academicyear + Semesterid + _csrf
  attendance: `${ERP_BASE}/index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput`,
  // Student Timetable — POST form with Academicyear + Semesterid + _csrf
  timetable: `${ERP_BASE}/index.php?r=timetables%2Funiversitymasteracademictimetableview%2Findexstudentindisearch`,
  // My CGPA & Results — direct GET, no year/sem filter (paginated if a pager exists)
  cgpa: `${ERP_BASE}/index.php?r=studentinfo%2Fstudentendexamresult%2Fsearchgetmycgpa`,
  // Exam Seating Room — direct GET, paginated
  seating: `${ERP_BASE}/index.php?r=examsection%2Fexam-invigilator-student-room-allotment-info%2Fstud_my_seating_plan`,
} as const;

export const ACADEMIC_YEARS = ['2026-2027', '2027-2028', '2025-2026', '2024-2025', '2023-2024'];
export const SEMESTERS = ['Odd Sem', 'Even Sem', 'Summer Term', 'Term3'] as const;
export type SemesterId = (typeof SEMESTERS)[number];

export function attendanceUrl(year: string, semester: string): string {
  return (
    `${ERP_ROUTES.attendance}` +
    `&Academicyear=${encodeURIComponent(year)}` +
    `&Semesterid=${encodeURIComponent(semester)}`
  );
}
