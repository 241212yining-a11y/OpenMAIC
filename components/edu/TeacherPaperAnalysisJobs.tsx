'use client';

import { useCallback, useEffect, useState } from 'react';

type SchoolClass = { id: string; name: string; gradeLabel: string | null };
type PaperJob = {
  jobId: string;
  classId: string;
  className: string;
  courseId: string;
  courseTitle: string;
  studentMembershipId: string;
  studentName: string | null;
  sessionId: string;
  paperId: string | null;
  status: 'created' | 'uploading' | 'running' | 'completed' | 'failed' | 'cancelled';
  enableStepGrading: boolean;
  enableAnalysis: boolean;
  failureCode: string | null;
  failureMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

const statusLabel: Record<PaperJob['status'], string> = {
  created: '等待上传试卷',
  uploading: '正在上传',
  running: '正在分析批改',
  completed: '分析完成，待教师复核',
  failed: '处理失败',
  cancelled: '已取消',
};

export function TeacherPaperAnalysisJobs() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [classId, setClassId] = useState('');
  const [jobs, setJobs] = useState<PaperJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [classResponse, jobResponse] = await Promise.all([
        fetch('/api/edu/classes', { cache: 'no-store' }),
        fetch('/api/edu/paper-analysis/jobs' + (classId ? '?classId=' + encodeURIComponent(classId) : ''), { cache: 'no-store' }),
      ]);
      const [classPayload, jobPayload] = await Promise.all([classResponse.json(), jobResponse.json()]);
      if (!classResponse.ok) throw new Error(classPayload?.error?.message || '读取班级失败');
      if (!jobResponse.ok) throw new Error(jobPayload?.error?.message || '读取试卷批改任务失败');
      setClasses((classPayload.classes ?? []) as SchoolClass[]);
      setJobs((jobPayload.jobs ?? []) as PaperJob[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取试卷批改任务失败');
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => { void load(); }, [load]);

  const runningCount = jobs.filter((job) => job.status === 'running' || job.status === 'uploading').length;
  const pendingReviewCount = jobs.filter((job) => job.status === 'completed').length;

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">精准学 · AI 辅助批改</p>
          <h2 className="mt-1 text-xl font-semibold">试卷批改任务</h2>
          <p className="mt-1 text-sm text-muted-foreground">集中查看学校内试卷识别、主观题和解题步骤批改任务；算法结果需教师复核后才能成为正式成绩。</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新任务'}
        </button>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">班级筛选
          <select value={classId} onChange={(event) => setClassId(event.target.value)} className="ml-3 min-w-48 rounded-lg border border-border bg-background px-3 py-2">
            <option value="">全部任教班级</option>
            {classes.map((item) => <option key={item.id} value={item.id}>{item.name}{item.gradeLabel ? ' · ' + item.gradeLabel : ''}</option>)}
          </select>
        </label>
        <span className="text-sm text-muted-foreground">共 {jobs.length} 项 · 处理中 {runningCount} 项 · 待教师复核 {pendingReviewCount} 项</span>
      </div>

      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取任务…</p> :
        jobs.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">暂无试卷批改任务。后续可从班级作业入口创建任务。</p> :
        <div className="mt-5 space-y-3">
          {jobs.map((job) => (
            <article key={job.jobId} className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{job.courseTitle}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{job.className} · {job.studentName || '学生'}</p>
                  <p className="mt-1 text-xs text-muted-foreground">创建于 {new Date(job.createdAt).toLocaleString()}</p>
                </div>
                <span className={'rounded-full px-2.5 py-1 text-xs ' + (job.status === 'failed' ? 'bg-destructive/10 text-destructive' : job.status === 'completed' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-muted text-muted-foreground')}>
                  {statusLabel[job.status]}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                {job.enableStepGrading ? <span className="rounded-md bg-muted px-2 py-1">解题步骤批改已启用</span> : null}
                {job.enableAnalysis ? <span className="rounded-md bg-muted px-2 py-1">错因分析已启用</span> : null}
                {job.paperId ? <span className="rounded-md bg-muted px-2 py-1">试卷编号：{job.paperId}</span> : null}
              </div>
              {job.status === 'failed' && job.failureMessage ? <p className="mt-3 text-sm text-destructive">{job.failureMessage}</p> : null}
              {job.status === 'completed' ? <p className="mt-3 text-sm text-muted-foreground">分析结果尚未接入教师成绩确认流程，不会自动计入正式成绩。</p> : null}
            </article>
          ))}
        </div>}
    </section>
  );
}
