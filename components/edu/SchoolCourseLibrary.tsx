'use client';

import { useCallback, useEffect, useState } from 'react';

type SchoolCourse = {
  id: string;
  stageId: string | null;
  title: string;
  subject: string;
  grade: string;
  durationMinutes: number;
  status: string;
  isOwnedByMe: boolean;
  updatedAt: string;
  latestVersion: number | null;
};

type CourseVersion = {
  id: string;
  versionNumber: number;
  createdAt: string;
  createdBy: string;
  outline: {
    learningObjectives?: string[];
    sections?: Array<{ title: string; durationMinutes: number }>;
  };
};

type QuizQuestionSummary = {
  id: string;
  question: string;
  type: string;
  options: Array<{ label: string; value: string }>;
};

type QuizAttempt = {
  id: string;
  classId: string;
  className: string;
  studentName: string | null;
  sceneId: string;
  sceneTitle: string;
  answers: Record<string, string | string[]>;
  objectiveResults: Array<{
    questionId: string;
    status: 'correct' | 'incorrect';
    earned: number;
  }>;
  objectiveEarned: number;
  objectiveTotal: number;
  needsTeacherReview: boolean;
  submittedAt: string;
  questions: QuizQuestionSummary[];
};

type CourseQuizResults = {
  attempts: QuizAttempt[];
  total: number;
  truncated: boolean;
};

function answerText(attempt: QuizAttempt, question: QuizQuestionSummary): string {
  const value = attempt.answers[question.id];
  if (value === undefined || value === null || value === '') return '未作答';
  const values = Array.isArray(value) ? value : [value];
  return values.map((item) =>
    question.options.find((option) => option.value === item)?.label ?? item,
  ).join('、');
}

function attemptSummary(attempt: QuizAttempt): string {
  if (attempt.objectiveTotal > 0) {
    return attempt.objectiveEarned + ' / ' + attempt.objectiveTotal + ' 分';
  }
  return attempt.needsTeacherReview ? '待教师评阅' : '已提交';
}

export function SchoolCourseLibrary() {
  const [currentRole, setCurrentRole] = useState<'teacher' | 'school_admin' | null>(null);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [courses, setCourses] = useState<SchoolCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<string, CourseVersion[]>>({});
  const [versionLoading, setVersionLoading] = useState<string | null>(null);
  const [resultsExpanded, setResultsExpanded] = useState<string | null>(null);
  const [quizResults, setQuizResults] = useState<Record<string, CourseQuizResults>>({});
  const [resultsLoading, setResultsLoading] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/edu/courses', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '学校课程库暂时不可用。');
      setCourses(payload.courses as SchoolCourse[]);
      setCurrentRole(payload.currentRole === 'school_admin' ? 'school_admin' : 'teacher');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取学校课程库失败。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  async function changeApproval(course: SchoolCourse, decision: 'submit' | 'approve' | 'return') {
    const prompts = {
      submit: '确认将该课程提交学校管理员审核？提交后课程将进入待审核状态。',
      approve: '确认审核通过该课程？通过后仍需分配到班级并单独发布，学生才可访问。',
      return: '确认退回该课程？课程将恢复为草稿状态。',
    };
    if (!window.confirm(prompts[decision])) return;
    setApprovalBusy(course.id); setError('');
    try {
      const response = await fetch('/api/edu/courses/' + encodeURIComponent(course.id) + '/approval', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ decision }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '课程审核操作失败。');
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '课程审核操作失败。');
    } finally { setApprovalBusy(null); }
  }

  async function toggleVersions(courseId: string) {
    if (expanded === courseId) {
      setExpanded(null);
      return;
    }
    setExpanded(courseId);
    if (versions[courseId]) return;
    setVersionLoading(courseId);
    try {
      const response = await fetch('/api/edu/courses/' + encodeURIComponent(courseId) + '/versions', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '读取课程版本失败。');
      setVersions((current) => ({ ...current, [courseId]: payload.versions as CourseVersion[] }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取课程版本失败。');
    } finally {
      setVersionLoading(null);
    }
  }

  async function toggleResults(courseId: string) {
    if (resultsExpanded === courseId) {
      setResultsExpanded(null);
      return;
    }
    setResultsExpanded(courseId);
    if (quizResults[courseId]) return;
    setResultsLoading(courseId);
    setError('');
    try {
      const response = await fetch(
        '/api/edu/courses/' + encodeURIComponent(courseId) + '/quiz-results',
        { cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error?.message || '读取学生答题记录失败。');
      }
      setQuizResults((current) => ({
        ...current,
        [courseId]: payload.data ?? payload,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取学生答题记录失败。');
      setResultsExpanded(null);
    } finally {
      setResultsLoading(null);
    }
  }

  async function refreshResults(courseId: string) {
    setResultsLoading(courseId);
    setError('');
    try {
      const response = await fetch(
        '/api/edu/courses/' + encodeURIComponent(courseId) + '/quiz-results',
        { cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '刷新学生答题记录失败。');
      setQuizResults((current) => ({
        ...current,
        [courseId]: payload.data ?? payload,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '刷新学生答题记录失败。');
    } finally {
      setResultsLoading(null);
    }
  }

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">学校教学资源</p>
          <h2 className="mt-1 text-xl font-semibold">学校课程库</h2>
          <p className="mt-1 text-sm text-muted-foreground">按学校隔离课程数据，查看课程版本、学生答题情况并继续进入课堂编辑。</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新课程库'}
        </button>
      </div>
      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取学校课程…</p> :
        courses.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">学校课程库暂时没有课程。教师生成并保存的课程会显示在这里。</p> :
          <div className="mt-4 divide-y divide-border">
            {courses.map((course) => {
              const results = quizResults[course.id];
              return (
                <article key={course.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-semibold">{course.title}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">课程状态：{course.status === 'published' ? '已审核通过（待按班级发布）' : course.status === 'review' ? '待学校管理员审核' : course.status === 'archived' ? '已归档' : '草稿'}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{course.subject} · {course.grade} · {course.durationMinutes} 分钟 · V{course.latestVersion ?? 0}</p>
                      <p className="mt-1 text-xs text-muted-foreground">更新于 {new Date(course.updatedAt).toLocaleString()}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {course.status === 'draft' && currentRole === 'teacher' && course.isOwnedByMe ? (
                        <button type="button" disabled={approvalBusy === course.id} onClick={() => void changeApproval(course, 'submit')} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">{approvalBusy === course.id ? '处理中…' : '提交审核'}</button>
                      ) : null}
                      {course.status === 'review' && currentRole === 'school_admin' ? (
                        <>
                          <button type="button" disabled={approvalBusy === course.id} onClick={() => void changeApproval(course, 'approve')} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">审核通过</button>
                          <button type="button" disabled={approvalBusy === course.id} onClick={() => void changeApproval(course, 'return')} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">退回修改</button>
                        </>
                      ) : null}
                      {course.stageId ? <a href={'/classroom/' + encodeURIComponent(course.stageId)} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">打开课堂</a> : null}
                      {course.stageId ? (
                        <button type="button" onClick={() => void toggleResults(course.id)} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                          {resultsExpanded === course.id ? '收起答题结果' : '学生答题结果'}
                        </button>
                      ) : null}
                      <button type="button" onClick={() => void toggleVersions(course.id)} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                        {expanded === course.id ? '收起版本' : '版本历史'}
                      </button>
                    </div>
                  </div>

                  {resultsExpanded === course.id ? (
                    <div className="mt-4 rounded-xl border border-border bg-muted/30 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold">学生答题记录</h4>
                          <p className="mt-1 text-xs text-muted-foreground">课程创建教师和本校管理员可查看该课程全量记录；其他任课教师仅能查看自己任教班级的记录。</p>
                        </div>
                        <button type="button" onClick={() => void refreshResults(course.id)} disabled={resultsLoading === course.id} className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-background disabled:opacity-50">
                          {resultsLoading === course.id ? '正在刷新…' : '刷新记录'}
                        </button>
                      </div>
                      {resultsLoading === course.id && !results ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">正在读取学生提交…</p>
                      ) : !results || results.attempts.length === 0 ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">暂时没有学生提交的测验记录。</p>
                      ) : (
                        <>
                          <p className="mt-3 text-xs text-muted-foreground">
                            共显示 {results.attempts.length} 条提交记录{results.truncated ? '（仅显示最近 500 条）' : ''}。
                          </p>
                          <div className="mt-3 space-y-3">
                            {results.attempts.map((attempt) => (
                              <article key={attempt.id} className="rounded-lg border border-border bg-card p-4">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-semibold">{attempt.studentName || '学生'} <span className="font-normal text-muted-foreground">· {attempt.className}</span></p>
                                    <p className="mt-1 text-xs text-muted-foreground">{attempt.sceneTitle} · {new Date(attempt.submittedAt).toLocaleString()}</p>
                                  </div>
                                  <div className="text-right">
                                    <p className="text-sm font-semibold tabular-nums">{attemptSummary(attempt)}</p>
                                    {attempt.needsTeacherReview ? <p className="mt-1 text-xs text-amber-700">含待教师评阅题</p> : null}
                                  </div>
                                </div>
                                {attempt.questions.length > 0 ? (
                                  <details className="mt-3 border-t border-border pt-3">
                                    <summary className="cursor-pointer text-xs font-medium text-primary">查看学生作答内容</summary>
                                    <div className="mt-3 space-y-3">
                                      {attempt.questions.map((question, index) => {
                                        const objective = attempt.objectiveResults.find((item) => item.questionId === question.id);
                                        return (
                                          <div key={question.id} className="rounded-lg bg-muted/40 p-3">
                                            <p className="text-xs text-muted-foreground">第 {index + 1} 题</p>
                                            <p className="mt-1 whitespace-pre-wrap text-sm font-medium">{question.question}</p>
                                            <p className="mt-2 whitespace-pre-wrap text-sm">
                                              学生作答：{answerText(attempt, question)}
                                            </p>
                                            {objective ? (
                                              <p className={'mt-1 text-xs ' + (objective.status === 'correct' ? 'text-emerald-700' : 'text-muted-foreground')}>
                                                {objective.status === 'correct' ? '正确' : '错误'} · 得分 {objective.earned}
                                              </p>
                                            ) : question.type === 'short_answer' ? (
                                              <p className="mt-1 text-xs text-amber-700">待教师评阅</p>
                                            ) : null}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </details>
                                ) : (
                                  <p className="mt-3 text-xs text-muted-foreground">当前课程版本无法读取题目描述，仍可查看本次客观题得分与提交时间。</p>
                                )}
                              </article>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  ) : null}

                  {expanded === course.id ? (
                    <div className="mt-3 rounded-xl bg-muted/50 p-4">
                      {versionLoading === course.id ? <p className="text-sm text-muted-foreground">正在读取版本…</p> :
                        (versions[course.id] ?? []).length === 0 ? <p className="text-sm text-muted-foreground">暂无版本记录。</p> :
                          <ol className="space-y-3">
                            {(versions[course.id] ?? []).map((version) => (
                              <li key={version.id} className="border-l-2 border-border pl-3">
                                <p className="text-sm font-medium">版本 V{version.versionNumber}</p>
                                <p className="mt-1 text-xs text-muted-foreground">{new Date(version.createdAt).toLocaleString()} · {version.outline.sections?.length ?? 0} 个教学环节</p>
                                {version.outline.learningObjectives?.length ? <p className="mt-1 text-xs text-muted-foreground">教学目标：{version.outline.learningObjectives.join('；')}</p> : null}
                              </li>
                            ))}
                          </ol>}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>}
    </section>
  );
}
