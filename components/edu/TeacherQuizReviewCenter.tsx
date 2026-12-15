'use client';

import { useCallback, useEffect, useState } from 'react';

type SchoolClass = { id: string; name: string; gradeLabel: string | null };
type Question = { id: string; question: string; type: string; points: number };
type Attempt = {
  attemptId: string;
  courseTitle: string;
  sceneId: string;
  stageId: string;
  studentName: string | null;
  studentMembershipId: string;
  answers: Record<string, string | string[]>;
  objectiveEarned: number | string;
  objectiveTotal: number | string;
  reviewStatus: 'pending' | 'reviewed' | 'not_required';
  finalEarned: number | string | null;
  finalTotal: number | string | null;
  teacherFeedback: string | null;
  submittedAt: string;
  questions: Question[];
};

export function TeacherQuizReviewCenter() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [classId, setClassId] = useState('');
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [scores, setScores] = useState<Record<string, Record<string, string>>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadClasses = useCallback(async () => {
    const response = await fetch('/api/edu/classes', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || '读取班级失败');
    const rows = (payload.classes ?? []) as SchoolClass[];
    setClasses(rows);
    if (!classId && rows.length) setClassId(rows[0].id);
  }, [classId]);

  const loadAttempts = useCallback(async (selectedClass: string) => {
    if (!selectedClass) { setAttempts([]); return; }
    const response = await fetch('/api/edu/classes/' + encodeURIComponent(selectedClass) + '/quiz-attempts', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || '读取测验答卷失败');
    setAttempts((payload.attempts ?? []) as Attempt[]);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await loadClasses();
      if (classId) await loadAttempts(classId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取批阅中心失败');
    } finally {
      setLoading(false);
    }
  }, [classId, loadAttempts, loadClasses]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (classId) {
      setLoading(true);
      void loadAttempts(classId).catch((cause) => setError(cause instanceof Error ? cause.message : '读取答卷失败')).finally(() => setLoading(false));
    } else {
      setAttempts([]);
    }
  }, [classId, loadAttempts]);

  async function submitReview(attempt: Attempt) {
    const shortQuestions = attempt.questions.filter((question) => question.type === 'short_answer');
    if (!shortQuestions.length) return;
    const questionScores: Record<string, number> = {};
    for (const question of shortQuestions) {
      const raw = scores[attempt.attemptId]?.[question.id];
      if (raw === undefined || raw.trim() === '') {
        setError('请完成每一道简答题的评分后再提交。');
        return;
      }
      const score = Number(raw);
      if (!Number.isFinite(score) || score < 0 || score > question.points) {
        setError('评分必须在每题 0 至该题满分之间。');
        return;
      }
      questionScores[question.id] = score;
    }
    setBusyId(attempt.attemptId);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/edu/quiz-attempts/' + encodeURIComponent(attempt.attemptId) + '/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ questionScores, feedback: feedback[attempt.attemptId] ?? '' }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '提交评阅失败');
      setNotice('评阅已保存，学生学习记录和正式成绩已同步更新。');
      await loadAttempts(classId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '提交评阅失败');
    } finally {
      setBusyId('');
    }
  }

  const pendingCount = attempts.filter((attempt) => attempt.reviewStatus === 'pending').length;

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">教师教学评价</p>
          <h2 className="mt-1 text-xl font-semibold">测验批阅中心</h2>
          <p className="mt-1 text-sm text-muted-foreground">查看学生答卷、评阅简答题，评阅完成后自动更新正式成绩和学习记录。</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新答卷'}
        </button>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700">{notice}</p> : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">选择班级
          <select value={classId} onChange={(event) => setClassId(event.target.value)} className="ml-3 min-w-48 rounded-lg border border-border bg-background px-3 py-2">
            <option value="">请选择班级</option>
            {classes.map((item) => <option key={item.id} value={item.id}>{item.name}{item.gradeLabel ? ' · ' + item.gradeLabel : ''}</option>)}
          </select>
        </label>
        <span className="text-sm text-muted-foreground">共 {attempts.length} 份答卷 · 待评阅 {pendingCount} 份</span>
      </div>

      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取答卷…</p> :
        !classId ? <p className="py-8 text-center text-sm text-muted-foreground">请先创建或选择一个班级。</p> :
        attempts.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">该班级暂时没有学生测验提交。</p> :
        <div className="mt-5 space-y-4">
          {attempts.map((attempt) => {
            const shortQuestions = attempt.questions.filter((question) => question.type === 'short_answer');
            const pending = attempt.reviewStatus === 'pending';
            return (
              <article key={attempt.attemptId} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{attempt.studentName || '学生'} <span className="font-normal text-muted-foreground">· {attempt.courseTitle}</span></p>
                    <p className="mt-1 text-xs text-muted-foreground">{attempt.sceneId} · 提交于 {new Date(attempt.submittedAt).toLocaleString()}</p>
                  </div>
                  <span className={'rounded-full px-2.5 py-1 text-xs ' + (pending ? 'bg-amber-500/10 text-amber-700' : 'bg-muted text-muted-foreground')}>
                    {pending ? '待教师评阅' : attempt.reviewStatus === 'reviewed' ? '已完成评阅' : '无需人工评阅'}
                  </span>
                </div>

                <div className="mt-3 rounded-lg bg-muted/40 p-3 text-sm">
                  客观题：{Number(attempt.objectiveEarned)} / {Number(attempt.objectiveTotal)}
                  {attempt.finalEarned !== null && attempt.finalTotal !== null ? <span className="ml-4 font-semibold">正式成绩：{Number(attempt.finalEarned)} / {Number(attempt.finalTotal)}</span> : <span className="ml-4 text-muted-foreground">正式总成绩待简答题评阅后生成</span>}
                </div>

                {shortQuestions.length ? <div className="mt-4 space-y-4">
                  {shortQuestions.map((question, index) => {
                    const answer = attempt.answers[question.id];
                    return (
                      <div key={question.id} className="rounded-lg border border-border p-3">
                        <p className="text-sm font-medium">简答题 {index + 1} · 满分 {question.points} 分</p>
                        <p className="mt-2 whitespace-pre-wrap text-sm">{question.question}</p>
                        <div className="mt-3 rounded-lg bg-muted/50 p-3">
                          <p className="text-xs text-muted-foreground">学生作答</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm">{Array.isArray(answer) ? answer.join('、') : answer || '（未作答）'}</p>
                        </div>
                        {pending ? <label className="mt-3 flex items-center gap-2 text-sm">教师评分
                          <input type="number" min="0" max={question.points} step="0.5" value={scores[attempt.attemptId]?.[question.id] ?? ''} onChange={(event) => setScores((current) => ({ ...current, [attempt.attemptId]: { ...current[attempt.attemptId], [question.id]: event.target.value } }))} className="w-24 rounded-lg border border-border bg-background px-3 py-2" />
                          <span className="text-muted-foreground">/ {question.points}</span>
                        </label> : null}
                      </div>
                    );
                  })}
                </div> : null}

                {pending ? <>
                  <label className="mt-4 block text-sm font-medium">教师总体反馈
                    <textarea rows={2} maxLength={4000} value={feedback[attempt.attemptId] ?? ''} onChange={(event) => setFeedback((current) => ({ ...current, [attempt.attemptId]: event.target.value }))} placeholder="写给学生的改进建议或鼓励…" className="mt-2 w-full rounded-lg border border-border bg-background p-3 text-sm" />
                  </label>
                  <button type="button" onClick={() => void submitReview(attempt)} disabled={busyId === attempt.attemptId || shortQuestions.length === 0} className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                    {busyId === attempt.attemptId ? '正在保存…' : '提交评阅并更新学习记录'}
                  </button>
                </> : attempt.teacherFeedback ? <p className="mt-3 rounded-lg bg-muted/40 p-3 text-sm">教师反馈：{attempt.teacherFeedback}</p> : null}
              </article>
            );
          })}
        </div>}
    </section>
  );
}
