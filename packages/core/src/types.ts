// Shared TypeScript interfaces for Attend Kro — KL ERP companion layer.

export type ClassType = 'L' | 'T' | 'P' | 'S';
export const CLASS_TYPES: ClassType[] = ['L', 'T', 'P', 'S'];
export const CLASS_LABELS: Record<ClassType, string> = {
  L: 'Lecture',
  T: 'Tutorial',
  P: 'Practical',
  S: 'Skill',
};

export type Day = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
export const DAYS: Day[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface LtpsCounts {
  attended: number;
  conducted: number;
}

export interface CourseAttendance {
  courseCode: string;
  courseName: string;
  L: LtpsCounts;
  T: LtpsCounts;
  P: LtpsCounts;
  S: LtpsCounts;
}

export interface TimetableEntry {
  day: Day;
  slot: string;
  start: string; // "09:00"
  end: string;   // "09:50"
  courseCode: string;
  courseName: string;
  type: ClassType;
  roomNo: string;
  faculty: string;
}

export interface SeatingPlan {
  refId: string;
  examDate: string;
  examType: 'In Semester' | 'End Semester';
  examSlot: 'am' | 'mn';
  courseCode: string;
  roomNo: string;
  /** Createon / created-at column when the ERP page carries one. */
  createon?: string;
}

export interface ResultRow {
  courseCode: string;
  courseName: string;
  grade: string;
  gradePoint: number;
  credits: number;
  promotion: string;
  regAcademicYear: string;
  regSem: string;
}

export interface CgpaSummary {
  registeredCredits: number;
  declaredCredits: number;
  obtainedCredits: number;
  awaitingCredits: number;
  cumulativeCredits: number;
  cgpa: number;
}

export interface StudentIdentity {
  universityId: string;
  name: string;
  avatarUrl: string;
}

export interface LtpsWeights {
  L: number;
  T: number;
  P: number;
  S: number;
}

export interface SemesterKey {
  academicYear: string; // "2026-2027"
  semester: string;     // "Odd Sem" | "Even Sem" | "Summer Term" | "Term3"
}

/** Full parsed snapshot of one student's ERP data for a given semester. */
export interface ErpSnapshot {
  identity: StudentIdentity;
  academicYear: string;
  semester: string;
  attendance: CourseAttendance[];
  timetable: TimetableEntry[];
  seating: SeatingPlan[];
  results: ResultRow[];
  cgpa: CgpaSummary;
  syncedAt: string; // ISO timestamp
}

export type AppSettings = {
  tutorialWeight: 1 | 0.5;      // KL ERP default 100% vs KLAttendly 50%
  attendanceThreshold: number;  // required %, default 75
};
export const DEFAULT_SETTINGS: AppSettings = {
  tutorialWeight: 1,
  attendanceThreshold: 75,
};
