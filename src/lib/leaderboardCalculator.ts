export interface LeaderboardRawInput {
  student_id: string;
  estimated_study_minutes: number;
  unique_questions_solved: number;
  difficult_questions_solved: number;
  target_study_minutes: number;
  target_questions: number;
  syllabus_progress_pct: number;
}

export interface LeaderboardWeights {
  absolute: { hours: number; questions: number; difficult: number };
  relative: { study_hours: number; questions: number; syllabus: number };
  relative_cap_pct: number;
}

export const DEFAULT_LEADERBOARD_WEIGHTS: LeaderboardWeights = {
  absolute: { hours: 0.4, questions: 0.35, difficult: 0.25 },
  relative: { study_hours: 0.4, questions: 0.35, syllabus: 0.25 },
  relative_cap_pct: 150,
};

export interface ComputedScore {
  student_id: string;
  study_hour_target_pct: number;
  question_target_pct: number;
  syllabus_progress_pct: number;
  overall_absolute_score: number;
  overall_relative_score: number;
}

export function computeLeaderboardScores(
  inputs: LeaderboardRawInput[],
  weights: LeaderboardWeights = DEFAULT_LEADERBOARD_WEIGHTS
): ComputedScore[] {
  if (inputs.length === 0) return [];

  const maxMinutes = Math.max(1, ...inputs.map((i) => i.estimated_study_minutes));
  const maxUnique = Math.max(1, ...inputs.map((i) => i.unique_questions_solved));
  const maxDifficult = Math.max(1, ...inputs.map((i) => i.difficult_questions_solved));

  return inputs.map((item) => {
    const absHoursNorm = (item.estimated_study_minutes / maxMinutes) * 100;
    const absQuestionsNorm = (item.unique_questions_solved / maxUnique) * 100;
    const absDiffNorm = (item.difficult_questions_solved / maxDifficult) * 100;

    const overallAbs =
      weights.absolute.hours * absHoursNorm +
      weights.absolute.questions * absQuestionsNorm +
      weights.absolute.difficult * absDiffNorm;

    const rawStudyPct = item.target_study_minutes > 0
      ? (item.estimated_study_minutes / item.target_study_minutes) * 100
      : 0;
    const rawQuestionPct = item.target_questions > 0
      ? (item.unique_questions_solved / item.target_questions) * 100
      : 0;

    const cappedStudyPct = Math.min(weights.relative_cap_pct, rawStudyPct);
    const cappedQuestionPct = Math.min(weights.relative_cap_pct, rawQuestionPct);
    const syllabusPct = Math.min(100, Math.max(0, item.syllabus_progress_pct));

    const overallRel =
      weights.relative.study_hours * cappedStudyPct +
      weights.relative.questions * cappedQuestionPct +
      weights.relative.syllabus * syllabusPct;

    return {
      student_id: item.student_id,
      study_hour_target_pct: Number(rawStudyPct.toFixed(2)),
      question_target_pct: Number(rawQuestionPct.toFixed(2)),
      syllabus_progress_pct: Number(syllabusPct.toFixed(2)),
      overall_absolute_score: Number(overallAbs.toFixed(2)),
      overall_relative_score: Number(overallRel.toFixed(2)),
    };
  });
}
