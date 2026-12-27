// Sanity tests for the weighted LTPS attendance engine, GPA predictor,
// room parser, and .ics exporter. Run: npm run test -w @attend-kro/core
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KL_DEFAULT_WEIGHTS,
  overallWeighted,
  simulateBunkRecovery,
  leaveImpact,
  weightedLtps,
} from './attendance.js';
import { predictWhatIf, GRADE_POINTS } from './gpa.js';
import { parseRoom } from './room.js';
import { timetablesToIcs } from './ics.js';
import { demoSnapshot } from './demo.js';
import { CourseAttendance } from './types.js';

function course(att: Partial<Record<'L' | 'T' | 'P' | 'S', [number, number]>>): CourseAttendance {
  const c = (v?: [number, number]) => ({ attended: v?.[0] ?? 0, conducted: v?.[1] ?? 0 });
  return {
    courseCode: 'X',
    courseName: 'Test',
    L: c(att.L),
    T: c(att.T),
    P: c(att.P),
    S: c(att.S),
  };
}

test('LTPS formula — exact KL rule', () => {
  // L 10/15, T 6/10, P 0/0, S 0/0 with default weights 1/1/0.5/0.25
  const r = weightedLtps(course({ L: [10, 15], T: [6, 10] }));
  // attended = 10*1 + 6*1 = 16; conducted = 15 + 10 = 25 -> 64
  assert.equal(r.percentage, 64);
});

test('empty course yields 100%', () => {
  assert.equal(weightedLtps(course({})).percentage, 100);
});

test('KLAttendly mode (T=0.5) changes the total', () => {
  const c = course({ L: [10, 15], T: [6, 10] });
  const kl = weightedLtps(c, KL_DEFAULT_WEIGHTS).percentage;       // 64
  const attendly = weightedLtps(c, { ...KL_DEFAULT_WEIGHTS, T: 0.5 }).percentage;
  assert.equal(kl, 64);
  assert.notEqual(attendly, kl);
});

test('bunk simulator reports safe skips', () => {
  const c = course({ L: [14, 15], T: [7, 7] });
  // attended = 21, conducted = 22 -> 96%
  const sim = simulateBunkRecovery({ course: c, threshold: 75, upcomingCount: 3, upcomingType: 'L' });
  assert.equal(sim.currentPct, 96);
  assert.ok(sim.safeSkips >= 1, `safeSkips should be >= 1, got ${sim.safeSkips}`);
  assert.ok(sim.allSkippedPct < sim.allAttendedPct);
});

test('overall weighted across courses', () => {
  const overall = overallWeighted(demoSnapshot().attendance);
  assert.ok(overall.conducted > 0);
  assert.ok(overall.percentage >= 0 && overall.percentage <= 100);
});

test('leave impact monotonically drops the percentage', () => {
  const courses = demoSnapshot().attendance;
  const out = leaveImpact({
    courses,
    upcoming: [
      { type: 'L', attended: 0, conducted: 3, weight: 1 },
      { type: 'P', attended: 0, conducted: 1, weight: 0.5 },
    ],
    threshold: 75,
  });
  assert.ok(out.afterLeavePct <= out.currentPct);
  assert.ok(out.perfectReturnPct >= out.currentPct);
});

test('what-if predictor: O on all upcoming beats F', () => {
  const cur = [
    { courseCode: 'A1', courseName: 'x', grade: 'A', gradePoint: 9, credits: 4, promotion: 'Promoted', regAcademicYear: '2025-2026', regSem: 'Odd Sem' },
  ];
  const up = [{ courseCode: 'B1', credits: 4 }];
  const best = predictWhatIf({ currentResults: cur, upcomingCourses: up, targetGrades: { B1: 'O' } });
  const worst = predictWhatIf({ currentResults: cur, upcomingCourses: up, targetGrades: { B1: 'F' } });
  assert.ok(best.predictedCgpa > worst.predictedCgpa);
  assert.equal(best.byGrade.O, best.predictedCgpa);
  assert.equal(GRADE_POINTS.O, 10);
});

test('room parser extracts block + floor + room', () => {
  const r = parseRoom('B-204');
  assert.equal(r.block, 'B');
  assert.equal(r.room, '204');
  assert.equal(r.floor, null);
  assert.equal(parseRoom('LH-301').block, 'LH');
  assert.equal(parseRoom('CL-1').block, 'CL');
});

test('ics exporter emits a valid VCALENDAR', () => {
  const ics = timetablesToIcs(demoSnapshot().timetable, { startDate: '2026-01-05' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY'));
  assert.ok(ics.includes('\r\n'), 'ICS must use CRLF line endings');
});
