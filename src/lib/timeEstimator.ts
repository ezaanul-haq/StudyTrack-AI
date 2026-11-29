import type { DedupStatus, DifficultyLevel, SolutionStatus } from '../types/database';

export interface BenchmarkRule {
  class_level: number;
  subject_id: string | null;
  difficulty: DifficultyLevel;
  base_minutes: number;
  partial_multiplier: number;
  unsolved_multiplier: number;
}

const DEFAULT_MINUTES: Record<DifficultyLevel, number> = {
  easy: 3,
  medium: 7,
  difficult: 15,
};

export function getStatusMultiplier(
  status: SolutionStatus,
  partialMultiplier = 0.5,
  unsolvedMultiplier = 0.15
): number {
  if (status === 'fully_solved') return 1;
  if (status === 'partially_solved') return partialMultiplier;
  return unsolvedMultiplier;
}

export function resolveBenchmark(
  benchmarks: BenchmarkRule[],
  classLevel: number,
  subjectId: string | null,
  difficulty: DifficultyLevel
): BenchmarkRule {
  const exactSubject = subjectId
    ? benchmarks.find(
        (b) => b.class_level === classLevel && b.subject_id === subjectId && b.difficulty === difficulty
      )
    : undefined;
  if (exactSubject) return exactSubject;

  const classFallback = benchmarks.find(
    (b) => b.class_level === classLevel && b.subject_id === null && b.difficulty === difficulty
  );
  if (classFallback) return classFallback;

  return {
    class_level: classLevel,
    subject_id: null,
    difficulty,
    base_minutes: DEFAULT_MINUTES[difficulty],
    partial_multiplier: 0.5,
    unsolved_multiplier: 0.15,
  };
}

export function calculateQuestionMinutes(params: {
  benchmarks: BenchmarkRule[];
  classLevel: number;
  subjectId: string | null;
  difficulty: DifficultyLevel;
  solutionStatus: SolutionStatus;
  dedupStatus: DedupStatus;
  previousBestStatus?: SolutionStatus | null;
}): { minutes: number; formulaLabel: string } {
  const { benchmarks, classLevel, subjectId, difficulty, solutionStatus, dedupStatus, previousBestStatus } = params;

  if (dedupStatus === 'exact_duplicate' || dedupStatus === 'near_duplicate' || dedupStatus === 'needs_review') {
    return {
      minutes: 0,
      formulaLabel: dedupStatus === 'needs_review' ? 'Pending review (0m until verified)' : 'Duplicate question (0m credit)',
    };
  }

  const rule = resolveBenchmark(benchmarks, classLevel, subjectId, difficulty);
  const newMult = getStatusMultiplier(solutionStatus, rule.partial_multiplier, rule.unsolved_multiplier);

  if (dedupStatus === 'upgraded_completion' && previousBestStatus) {
    const oldMult = getStatusMultiplier(previousBestStatus, rule.partial_multiplier, rule.unsolved_multiplier);
    const deltaMult = Math.max(0, newMult - oldMult);
    const minutes = Number((rule.base_minutes * deltaMult).toFixed(2));
    return {
      minutes,
      formulaLabel: `${rule.base_minutes}m × (${newMult} - ${oldMult}) upgrade delta`,
    };
  }

  const minutes = Number((rule.base_minutes * newMult).toFixed(2));
  return {
    minutes,
    formulaLabel: `${rule.base_minutes}m (${difficulty}) × ${newMult} (${solutionStatus.replace('_', ' ')})`,
  };
}
