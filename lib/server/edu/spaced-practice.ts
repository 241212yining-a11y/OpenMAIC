export type SpacedPracticeInput = {
  isCorrect: boolean | null;
  earnedScore: number | null;
  totalScore: number | null;
};

export type SpacedPracticeRecommendation = {
  intervalDays: 1 | 3 | 7;
  scoreRate: number | null;
  rationale: string;
};

/**
 * Conservative teacher-facing scheduling heuristic.
 * It does not estimate mastery and intentionally returns null when the
 * latest verified evidence has no scored/correctness outcome.
 */
export function recommendSpacedPractice(
  input: SpacedPracticeInput,
): SpacedPracticeRecommendation | null {
  const scoreRate =
    input.earnedScore !== null &&
    input.totalScore !== null &&
    Number.isFinite(input.earnedScore) &&
    Number.isFinite(input.totalScore) &&
    input.totalScore > 0
      ? input.earnedScore / input.totalScore
      : null;
  if (input.isCorrect === null && scoreRate === null) return null;

  const intervalDays: 1 | 3 | 7 =
    input.isCorrect === false || (scoreRate !== null && scoreRate < 0.6)
      ? 1
      : scoreRate !== null && scoreRate < 0.8
        ? 3
        : 7;
  const rationale =
    intervalDays === 1
      ? '最近一次教师确认表现为错误或得分率低于60%，建议较短间隔再次检查。'
      : intervalDays === 3
        ? '最近一次得分率处于60%至80%之间，建议3天后复习检查。'
        : '最近一次教师确认表现达到当前规则的较高区间，建议7天后再次检查；不代表已经掌握。';
  return { intervalDays, scoreRate, rationale };
}
