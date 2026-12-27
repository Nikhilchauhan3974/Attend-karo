// Weighted LTPS attendance engine — exact KL University rule.
import {
  ClassType,
  CourseAttendance,
  LtpsWeights,
} from './types.js';

export const KL_DEFAULT_WEIGHTS: LtpsWeights = {
  L: 1.0,
  T: 1.0,
  P: 0.5,
  S: 0.25,
};

/** KLAttendly mode: Tutorial counts half. */
export const KL_ATTENDLY_WEIGHTS: LtpsWeights = {
  L: 1.0,
  T: 0.5,
  P: 0.5,
  S: 0.25,
};

export function weightsFor(tutorialWeight: number): LtpsWeights {
  return { L: 1.0, T: tutorialWeight, P: 0.5, S: 0.25 };
}

export interface WeightedResult {
  attended: number;
  conducted: number;
  percentage: number; // 0-100, Math.ceil
}

export function weightedLtps(
  course: Pick<CourseAttendance, 'L' | 'T' | 'P' | 'S'>,
  w: LtpsWeights = KL_DEFAULT_WEIGHTS
): WeightedResult {
  const weightedAttended =
    course.L.attended * w.L +
    course.T.attended * w.T +
    course.P.attended * w.P +
    course.S.attended * w.S;
  const weightedConducted =
    course.L.conducted * w.L +
    course.T.conducted * w.T +
    course.P.conducted * w.P +
    course.S.conducted * w.S;
  const percentage =
    weightedConducted > 0
      ? Math.ceil((weightedAttended / weightedConducted) * 100)
      : 100;
  return {
    attended: weightedAttended,
    conducted: weightedConducted,
    percentage,
  };
}

export function overallWeighted(
  courses: CourseAttendance[],
  w: LtpsWeights = KL_DEFAULT_WEIGHTS
): WeightedResult {
  let attended = 0;
  let conducted = 0;
  for (const c of courses) {
    const r = weightedLtps(c, w);
    attended += r.attended;
    conducted += r.conducted;
  }
  const percentage =
    conducted > 0 ? Math.ceil((attended / conducted) * 100) : 100;
  return { attended, conducted, percentage };
}

export interface ClassProjection {
  type: ClassType;
  attended: number;
  conducted: number;
  weight: number;
}

/**
 * Bunk / recovery simulator.
 * Given a course, a threshold %, and N upcoming classes of a given type,
 * compute:
 *  - percentage if ALL upcoming classes are attended ("recovery"),
 *  - percentage if ONLY the first `bunk` are missed ("bunk"),
 *  - the maximum number of consecutive classes that can be missed while
 *    still clearing the threshold.
 */
export interface SimulatorInput {
  course: CourseAttendance;
  threshold: number;
  upcomingCount: number;
  upcomingType: ClassType;
  weights?: LtpsWeights;
}

export interface SimulatorOutput {
  currentPct: number;
  allAttendedPct: number;
  allSkippedPct: number;
  safeSkips: number; // max classes that can be skipped of upcomingCount
  needs: 'none' | 'attend-some' | 'impossible' | 'ok';
}

export function simulateBunkRecovery(input: SimulatorInput): SimulatorOutput {
  const w = input.weights ?? KL_DEFAULT_WEIGHTS;
  const { course, threshold, upcomingCount, upcomingType } = input;

  const current = weightedLtps(course, w);
  const baseAtt = current.attended;
  const baseCond = current.conducted;
  const weight = w[upcomingType];

  const pctIf = (extraAtt: number, extraCond: number): number => {
    const c = baseCond + extraCond;
    return c > 0 ? Math.ceil(((baseAtt + extraAtt) / c) * 100) : 100;
  };

  const allAttendedPct = pctIf(upcomingCount * weight, upcomingCount * weight);
  const allSkippedPct = pctIf(0, upcomingCount * weight);

  let safeSkips = 0;
  for (let skip = 0; skip <= upcomingCount; skip++) {
    const att = (upcomingCount - skip) * weight;
    const cond = upcomingCount * weight;
    const p = pctIf(att, cond);
    if (p >= threshold) safeSkips = skip;
  }

  let needs: SimulatorOutput['needs'];
  if (current.percentage >= threshold) {
    needs = 'none';
  } else if (allAttendedPct >= threshold) {
    needs = 'attend-some';
  } else {
    needs = 'impossible';
  }
  if (current.percentage >= threshold && needs === 'none') needs = 'none';

  return {
    currentPct: current.percentage,
    allAttendedPct,
    allSkippedPct,
    safeSkips,
    needs,
  };
}

/**
 * Date-range leave impact: given upcoming classes of mixed types on specific
 * days, compute overall % after the leave (all skipped) vs after returning
 * with perfect attendance.
 */
export interface LeaveImpactInput {
  courses: CourseAttendance[];
  upcoming: ClassProjection[];
  threshold: number;
  weights?: LtpsWeights;
}

export interface LeaveImpactOutput {
  currentPct: number;
  afterLeavePct: number; // every upcoming class skipped
  perfectReturnPct: number; // perfect attendance after leave
  thresholdOkAfterLeave: boolean;
  deficitPoints: number; // currentPct - afterLeavePct
}

export function leaveImpact(input: LeaveImpactInput): LeaveImpactOutput {
  const w = input.weights ?? KL_DEFAULT_WEIGHTS;
  const current = overallWeighted(input.courses, w);

  let skippedCond = 0;
  let perfectAtt = 0;
  for (const up of input.upcoming) {
    skippedCond += up.conducted * w[up.type];
    perfectAtt += up.conducted * w[up.type];
  }

  const after =
    current.conducted + skippedCond > 0
      ? Math.ceil(
          (current.attended / (current.conducted + skippedCond)) * 100
        )
      : 100;
  const perfect =
    current.conducted + skippedCond > 0
      ? Math.ceil(
          ((current.attended + perfectAtt) / (current.conducted + skippedCond)) *
            100
        )
      : 100;

  return {
    currentPct: current.percentage,
    afterLeavePct: after,
    perfectReturnPct: perfect,
    thresholdOkAfterLeave: after >= input.threshold,
    deficitPoints: current.percentage - after,
  };
}
