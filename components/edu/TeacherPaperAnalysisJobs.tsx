'use client';

import { useCallback, useEffect, useState } from 'react';

type SchoolClass = { id: string; name: string; gradeLabel: string | null; isMyClass?: boolean };
type ClassStudent = { membershipId: string; displayName: string | null; memberType: 'teacher' | 'student' };
type ClassCourse = { courseId: string; title: string; subject: string; grade: string; status: string; isPublishedToClass: boolean };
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
  const [students, setStudents] = useState<ClassStudent[]>([]);
  const [courses, setCourses] = useState<ClassCourse[]>([]);
  const [studentId, setStudentId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [enableStepGrading, setEnableStepGrading] = useState(true);
  const [enableAnalysis, setEnableAnalysis] = useState(true);
  const [jobs, setJobs] = useState<PaperJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [classResponse, jobResponse] = await Promise.all([
        fetch('/api/edu/classes', { cache: 'no-store' }),
        fetch('/api/edu/paper-analysis/jobs' + (classId ? '?classId=' + encodeURIComponent(classId) : ''), { cache: 'no-store' }),
      ]);
      const [classPayload, jobPayload] = await Promise.all([classResponse.json(), jobResponse.json()]);
      if (!classResponse.ok) throw new Error(classPayload?.error || '读取班级失败');
      if (!jobResponse.ok) throw new Error(jobPayload?.error || '读取试卷批改任务失败');
      setClasses((classPayload.classes ?? []).filter((item: SchoolClass) => item.id && item.isMyClass) as SchoolClass[]);
      setJobs((jobPayload.jobs ?? []) as PaperJob[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取试卷批改任务失败');
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!classId) {
      setStudents([]);
      setCourses([]);
      setStudentId('');
      setCourseId('');
      return;
    }
    let cancelled = false;
    setLoadingRoster(true);
    setStudents([]);
    setCourses([]);
    setStudentId('');
    setCourseId('');
    Promise.all([
      fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/members', { cache: 'no-store' }),
      fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/courses', { cache: 'no-store' }),
    ]).then(async ([memberResponse, courseResponse]) => {
      const [memberPayload, coursePayload] = await Promise.all([memberResponse.json(), courseResponse.json()]);
      if (!memberResponse.ok) throw new Error(memberPayload?.error || '读取班级学生失败');
      if (!courseResponse.ok) throw new Error(coursePayload?.error || '读取班级课程失败');
      if (cancelled) return;
      const trustedStudents = (memberPayload.members ?? []).filter((member: ClassStudent) => member.memberType === 'student');
      const publishedCourses = (coursePayload.courses ?? []).filter((course: ClassCourse) => course.isPublishedToClass && course.status === 'published');
      setStudents(trustedStudents);
      setCourses(publishedCourses);
      setStudentId(trustedStudents[0]?.membershipId ?? '');
      setCourseId(publishedCourses[0]?.courseId ?? '');
    }).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : '读取班级信息失败');
    }).finally(() => {
      if (!cancelled) setLoadingRoster(false);
    });
    return () => { cancelled = true; };
  }, [classId]);

  async function createJob() {
    if (!classId || !studentId || !courseId) return;
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/edu/paper-analysis/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, studentMembershipId: studentId, courseId, enableStepGrading, enableAnalysis }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || '创建批改任务失败');
      setSelectedJobId(payload?.data?.jobId ?? payload?.jobId ?? '');
      setNotice('批改任务已创建。请在下方上传试卷图片；上传后将由服务端登记到精准学。');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建批改任务失败');
    } finally {
      setCreating(false);
    }
  }


  async function uploadPaperImage(file: File) {
    if (!selectedJobId) return;
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.set('file', file);
      const response = await fetch('/api/edu/paper-analysis/jobs/' + encodeURIComponent(selectedJobId) + '/images', {
        method: 'POST',
        body: form,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || '上传或登记图片失败');
      setNotice('图片已安全保存并完成精准学登记。可继续上传同一份试卷的其他页。');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '上传试卷图片失败');
    } finally {
      setUploading(false);
    }
  }

  const runningCount = jobs.filter((job) => job.status === 'running' || job.status === 'uploading').length;
  const pendingReviewCount = jobs.filter((job) => job.status === 'completed').length;
  const selectedStudent = students.find((item) => item.membershipId === studentId);
  const selectedCourse = courses.find((item) => item.courseId === courseId);

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">精准学 · AI 辅助批改</p>
          <h2 className="mt-1 text-xl font-semibold">试卷批改任务</h2>
          <p className="mt-1 text-sm text-muted-foreground">教师选择班级、可信学生和已发布课程，建立学校私有批改任务；算法结果须经教师复核。</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新任务'}
        </button>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-lg bg-primary/5 p-3 text-sm text-foreground">{notice}</p> : null}

      <div className="mt-5 rounded-xl border border-border p-4">
        <h3 className="font-semibold">创建试卷批改任务</h3>
        <p className="mt-1 text-sm text-muted-foreground">只能选择本校班级名册中已通过可信身份核验的学生，以及明确发布到该班级的课程。</p>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="text-sm font-medium">班级
            <select value={classId} onChange={(event) => setClassId(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2">
              <option value="">请选择班级</option>
              {classes.filter((item) => item.id).map((item) => <option key={item.id} value={item.id}>{item.name}{item.gradeLabel ? ' · ' + item.gradeLabel : ''}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">学生
            <select value={studentId} onChange={(event) => setStudentId(event.target.value)} disabled={!classId || loadingRoster} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-50">
              <option value="">请选择可信身份学生</option>
              {students.map((item) => <option key={item.membershipId} value={item.membershipId}>{item.displayName || '未命名学生'}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">已发布课程
            <select value={courseId} onChange={(event) => setCourseId(event.target.value)} disabled={!classId || loadingRoster} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-50">
              <option value="">请选择课程</option>
              {courses.map((item) => <option key={item.courseId} value={item.courseId}>{item.title}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-5 text-sm">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={enableStepGrading} onChange={(event) => setEnableStepGrading(event.target.checked)} />启用解题步骤批改</label>
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={enableAnalysis} onChange={(event) => setEnableAnalysis(event.target.checked)} />启用错因分析</label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void createJob()} disabled={creating || loadingRoster || !classId || !studentId || !courseId} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
            {creating ? '正在创建…' : '创建批改任务'}
          </button>
          {loadingRoster ? <span className="text-sm text-muted-foreground">正在读取班级名册和课程…</span> : null}
          {classId && !loadingRoster && students.length === 0 ? <span className="text-sm text-muted-foreground">该班级暂无可用于批改的可信身份学生。</span> : null}
          {classId && !loadingRoster && courses.length === 0 ? <span className="text-sm text-muted-foreground">该班级暂无已发布课程，请先在课程管理中发布。</span> : null}
        </div>
        {selectedStudent && selectedCourse ? <p className="mt-3 text-xs text-muted-foreground">将为 {selectedStudent.displayName || '该学生'} 创建课程「{selectedCourse.title}」的私有批改任务。</p> : null}
        {selectedJobId ? <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3"><label className="block text-sm font-medium">上传试卷图片（JPEG / PNG / WebP，单张不超过 10 MB）<input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadPaperImage(file); event.currentTarget.value = ''; }} className="mt-2 block w-full text-sm" /></label>{uploading ? <p className="mt-2 text-sm text-muted-foreground">正在上传并登记到精准学…</p> : null}<p className="mt-1 text-xs text-muted-foreground">请按试卷页序逐张上传。图片通过短时签名地址提供给批改服务，不生成永久公开链接。</p></div> : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">任务列表筛选
          <select value={classId} onChange={(event) => setClassId(event.target.value)} className="ml-3 min-w-48 rounded-lg border border-border bg-background px-3 py-2">
            <option value="">全部任教班级</option>
            {classes.filter((item) => item.id).map((item) => <option key={item.id} value={item.id}>{item.name}{item.gradeLabel ? ' · ' + item.gradeLabel : ''}</option>)}
          </select>
        </label>
        <span className="text-sm text-muted-foreground">共 {jobs.length} 项 · 处理中 {runningCount} 项 · 待教师复核 {pendingReviewCount} 项</span>
      </div>

      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取任务…</p> :
        jobs.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">暂无试卷批改任务。</p> :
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
