// SGPA / CGPA engine with end-semester "What-If" predictor.
import { ResultRow, CgpaSummary } from './types.js';

/** KL University 10-point grading scale. */
export const GRADE_POINTS: Record<string, number> = {
  O: 10,
  A: 9,
  B: 8,
  C: 7,
  D: 6,
  P: 5,
  F: 0,
};

export function gradeForPoint(point: number): string {
  if (point >= 10) return 'O';
  if (point >= 9) return 'A';
  if (point >= 8) return 'B';
  if (point >= 7) return 'C';
  if (point >= 6) return 'D';
  if (point >= 5) return 'P';
  return 'F';
}

export function computeCgpaFromResults(results: ResultRow[]): CgpaSummary {
  const totalCredits = results.reduce((s, r) => s + r.credits, 0);
  const weighted = results.reduce(
    (s, r) => s + (r.gradePoint * r.credits),
    0
  );
  const cgpa = totalCredits > 0 ? Math.round((weighted / totalCredits) * 100) / 100 : 0;
  return {
    registeredCredits: totalCredits,
    declaredCredits: totalCredits,
    obtainedCredits: totalCredits,
    awaitingCredits: 0,
    cumulativeCredits: totalCredits,
    cgpa,
  };
}

export interface WhatIfInput {
  currentResults: ResultRow[]; // declared results so far
  upcomingCourses: { courseCode: string; credits: number }[];
  targetGrades: Record<string, string>; // courseCode -> grade letter
}

export interface WhatIfOutput {
  currentCgpa: number;
  predictedCgpa: number;
  delta: number;
  predictedSgpa: number; // SGPA of upcoming term only
  byGrade: Record<string, number>; // grade letter -> resulting CGPA
}

export function predictWhatIf(input: WhatIfInput): WhatIfOutput {
  const cur = computeCgpaFromResults(input.currentResults);
  const declaredCredits = cur.cumulativeCredits;
  const weightedSoFar = input.currentResults.reduce(
    (s, r) => s + GRADE_POINTS[r.grade] * r.credits,
    0
  );

  const upcomingCredits = input.upcomingCourses.reduce(
    (s, c) => s + c.credits,
    0
  );
  let upcomingWeighted = 0;
  for (const c of input.upcomingCourses) {
    const g = input.targetGrades[c.courseCode] ?? 'O';
    upcomingWeighted += (GRADE_POINTS[g] ?? 0) * c.credits;
  }

  const totalCredits = declaredCredits + upcomingCredits;
  const predictedCgpa =
    totalCredits > 0
      ? Math.round(((weightedSoFar + upcomingWeighted) / totalCredits) * 100) /
          100
      : 0;

  const predictedSgpa =
    upcomingCredits > 0
      ? Math.round((upcomingWeighted / upcomingCredits) * 100) / 100
      : 0;

  const byGrade: Record<string, number> = {};
  for (const g of ['O', 'A', 'B', 'C', 'D', 'P']) {
    const w = GRADE_POINTS[g] * upcomingCredits;
    byGrade[g] =
      totalCredits > 0
        ? Math.round(((weightedSoFar + w) / totalCredits) * 100) / 100
        : 0;
  }

  return {
    currentCgpa: cur.cgpa,
    predictedCgpa,
    delta: Math.round((predictedCgpa - cur.cgpa) * 100) / 100,
    predictedSgpa,
    byGrade,
  };
}
