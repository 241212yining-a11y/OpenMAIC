import { describe, expect, it } from 'vitest';

import { calculateNextReviewAt, compareVerifiedScores, recommendSpacedPractice } from '@/lib/server/edu/spaced-practice';

describe('teacher-facing spaced practice interval policy', () => {
  it('does not schedule an interval when the latest verified evidence has no outcome', () => {
    expect(recommendSpacedPractice({ isCorrect: null, earnedScore: null, totalScore: null })).toBeNull();
  });

  it('suggests one day after an incorrect answer or a score below 60 percent', () => {
    expect(recommendSpacedPractice({ isCorrect: false, earnedScore: 9, totalScore: 10 })?.intervalDays).toBe(1);
    expect(recommendSpacedPractice({ isCorrect: null, earnedScore: 5, totalScore: 10 })?.intervalDays).toBe(1);
  });

  it('suggests three days for scores from 60 percent up to but excluding 80 percent', () => {
    expect(recommendSpacedPractice({ isCorrect: null, earnedScore: 6, totalScore: 10 })?.intervalDays).toBe(3);
    expect(recommendSpacedPractice({ isCorrect: null, earnedScore: 79, totalScore: 100 })?.intervalDays).toBe(3);
  });

  it('suggests seven days at 80 percent or above without claiming mastery', () => {
    const result = recommendSpacedPractice({ isCorrect: true, earnedScore: 8, totalScore: 10 });
    expect(result?.intervalDays).toBe(7);
    expect(result?.rationale).toContain('不代表已经掌握');
  });

  it('rejects invalid score denominators as score evidence', () => {
    expect(recommendSpacedPractice({ isCorrect: null, earnedScore: 5, totalScore: 0 })).toBeNull();
  });
});


describe('verified spaced-practice progress helpers', () => {
  it('compares the latest two valid scored records in percentage points', () => {
    expect(compareVerifiedScores(
      { earnedScore: 8, totalScore: 10 },
      { earnedScore: 6, totalScore: 10 },
    )).toEqual({ latestScoreRate: 80, previousScoreRate: 60, scoreRateDelta: 20 });
  });

  it('does not invent a trend when either scored record is missing or invalid', () => {
    expect(compareVerifiedScores(
      { earnedScore: 8, totalScore: 10 },
      null,
    )).toEqual({ latestScoreRate: 80, previousScoreRate: null, scoreRateDelta: null });
    expect(compareVerifiedScores(
      { earnedScore: 9, totalScore: 0 },
      { earnedScore: 6, totalScore: 10 },
    ).latestScoreRate).toBeNull();
  });

  it('calculates a due timestamp from verified evidence time and a positive whole-day interval', () => {
    expect(calculateNextReviewAt('2026-12-01T00:00:00.000Z', 3))
      .toBe('2026-12-04T00:00:00.000Z');
    expect(calculateNextReviewAt('invalid-date', 3)).toBeNull();
    expect(calculateNextReviewAt('2026-12-01T00:00:00.000Z', null)).toBeNull();
  });
});
