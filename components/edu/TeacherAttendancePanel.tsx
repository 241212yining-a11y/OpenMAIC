'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type Student = { membershipId: string; displayName: string | null };
type Mark = { studentMembershipId: string; status: 'present' | 'late' | 'absent' | 'leave'; note: string; markedAt: string };
type Session = {
  id: string; title: string; sessionDate: string; status: 'open' | 'closed';
  markedCount: number; presentCount: number; lateCount: number; absentCount: number; leaveCount: number;
  records: Mark[];
};
type Course = { courseId: string; title: string; subject: string; grade: string };

const statusLabels: Record<Mark['status'], string> = {
  present: '出勤', late: '迟到', absent: '缺勤', leave: '请假',
};

export function TeacherAttendancePanel({ classId, courses }: { classId: string; courses: Course[] }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [title, setTitle] = useState('课堂考勤');
  const [sessionDate, setSessionDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [courseId, setCourseId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyStudent, setBusyStudent] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/attendance', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || '读取考勤数据失败。');
      const nextSessions = (body.sessions ?? []) as Session[];
      setStudents((body.students ?? []) as Student[]);
      setSessions(nextSessions);
      setSelectedId((current) => nextSessions.some((item) => item.id === current)
        ? current
        : (nextSessions.find((item) => item.status === 'open') ?? nextSessions[0])?.id ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取考勤数据失败。');
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => { void reload(); }, [reload]);

  const selected = useMemo(() => sessions.find((item) => item.id === selectedId) ?? null, [sessions, selectedId]);
  const marks = useMemo(() => new Map((selected?.records ?? []).map((record) => [record.studentMembershipId, record])), [selected]);

  async function createSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true); setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/attendance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ title, sessionDate, courseId: courseId || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || '创建考勤场次失败。');
      await reload();
      setSelectedId(body.session.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建考勤场次失败。');
    } finally { setCreating(false); }
  }

  async function mark(studentMembershipId: string, status: Mark['status']) {
    if (!selected || selected.status !== 'open') return;
    setBusyStudent(studentMembershipId); setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/attendance', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ action: 'mark', sessionId: selected.id, studentMembershipId, status }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || '登记考勤失败。');
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '登记考勤失败。');
    } finally { setBusyStudent(''); }
  }

  async function closeSession() {
    if (!selected || selected.status !== 'open' || !window.confirm('结束本次考勤？结束后不能继续修改本场考勤记录。')) return;
    setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/attendance', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ action: 'close', sessionId: selected.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || '结束考勤失败。');
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '结束考勤失败。');
    }
  }

  return (
    <section className="mt-5 border-t border-border pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">课堂考勤</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">由教师按实际课堂情况登记出勤、迟到、缺勤或请假。系统不通过设备位置或在线状态自动推断学生出勤。</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">刷新考勤</button>
      </div>
      {error ? <p role="alert" className="mt-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      <form onSubmit={createSession} className="mt-3 grid gap-2 rounded-xl bg-muted/40 p-3 sm:grid-cols-2">
        <label className="text-xs">考勤名称<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
        <label className="text-xs">日期<input required type="date" value={sessionDate} onChange={(event) => setSessionDate(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
        <label className="text-xs sm:col-span-2">关联课程（可选）<select value={courseId} onChange={(event) => setCourseId(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="">不关联具体课程</option>{courses.map((course) => <option key={course.courseId} value={course.courseId}>{course.title} · {course.subject}</option>)}</select></label>
        <button disabled={creating} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50 sm:col-span-2">{creating ? '正在创建…' : '创建考勤场次'}</button>
      </form>
      {loading ? <p className="py-4 text-center text-xs text-muted-foreground">正在读取考勤…</p> : sessions.length ? (
        <div className="mt-4 space-y-3">
          <label className="block text-xs">考勤场次<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">{sessions.map((session) => <option key={session.id} value={session.id}>{session.sessionDate} · {session.title} · {session.status === 'open' ? '进行中' : '已结束'}</option>)}</select></label>
          {selected ? <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs"><span>已登记 {selected.markedCount}/{students.length}</span><span>出勤 {selected.presentCount}</span><span>迟到 {selected.lateCount}</span><span>缺勤 {selected.absentCount}</span><span>请假 {selected.leaveCount}</span></div>
              {selected.status === 'open' ? <button type="button" onClick={() => void closeSession()} className="rounded-lg border border-border px-2 py-1.5 text-xs">结束考勤</button> : <span className="text-xs text-muted-foreground">本场考勤已锁定</span>}
            </div>
            <div className="divide-y divide-border rounded-lg border border-border">
              {students.map((student) => {
                const current = marks.get(student.membershipId);
                return <div key={student.membershipId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0"><p className="text-sm font-medium">{student.displayName || '未设置显示名称'}</p><p className="text-xs text-muted-foreground">{current ? '已登记：' + statusLabels[current.status] : '尚未登记'}</p></div>
                  <select aria-label={(student.displayName || '学生') + '考勤状态'} disabled={selected.status !== 'open' || busyStudent === student.membershipId} value={current?.status ?? ''} onChange={(event) => { if (event.target.value) void mark(student.membershipId, event.target.value as Mark['status']); }} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs disabled:opacity-50">
                    <option value="" disabled>登记状态</option><option value="present">出勤</option><option value="late">迟到</option><option value="absent">缺勤</option><option value="leave">请假</option>
                  </select>
                </div>;
              })}
              {!students.length ? <p className="p-4 text-center text-xs text-muted-foreground">当前班级暂无学生名册。</p> : null}
            </div>
          </> : null}
        </div>
      ) : <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">暂无考勤记录，创建场次后即可登记学生出勤。</p>}
    </section>
  );
}
