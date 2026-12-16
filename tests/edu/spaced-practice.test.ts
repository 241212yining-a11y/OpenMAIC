import { describe, expect, it } from 'vitest';

import { recommendSpacedPractice } from '@/lib/server/edu/spaced-practice';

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
