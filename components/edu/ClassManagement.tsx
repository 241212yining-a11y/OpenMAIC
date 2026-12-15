'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

type SchoolClass = {
  id: string;
  name: string;
  gradeLabel: string | null;
  academicYear: string | null;
  studentCount: number;
  teacherCount: number;
  isMyClass: boolean;
};
type ClassMember = {
  membershipId: string;
  displayName: string | null;
  memberType: 'teacher' | 'student';
  joinedAt: string;
};

export function ClassManagement() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [members, setMembers] = useState<ClassMember[]>([]);
  const [name, setName] = useState('');
  const [gradeLabel, setGradeLabel] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [membershipId, setMembershipId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classes', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '读取班级失败。');
      setClasses(payload.classes as SchoolClass[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取班级失败。');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMembers = useCallback(async (classId: string) => {
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/members', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '读取班级名册失败。');
      setMembers(payload.members as ClassMember[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取班级名册失败。');
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  async function createClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, gradeLabel, academicYear }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '创建班级失败。');
      setName('');
      await reload();
      setSelected(payload.class.id as string);
      await loadMembers(payload.class.id as string);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建班级失败。');
    } finally {
      setBusy(false);
    }
  }

  async function addStudent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(selected) + '/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membershipId, memberType: 'student' }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '添加学生失败。');
      setMembershipId('');
      await loadMembers(selected);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '添加学生失败。');
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(id: string) {
    if (!selected || !window.confirm('确定将该成员移出班级吗？不会删除学校成员账号。')) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(selected) + '/members', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membershipId: id }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '移除成员失败。');
      await loadMembers(selected);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '移除成员失败。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">学校教学组织</p>
          <h2 className="mt-1 text-xl font-semibold">班级管理</h2>
          <p className="mt-1 text-sm text-muted-foreground">创建班级、维护任课教师和学生成员关系。</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新班级'}
        </button>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}

      <form onSubmit={createClass} className="mt-5 grid gap-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-4">
        <label className="text-sm">班级名称<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：七年级一班" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="text-sm">年级<input maxLength={80} value={gradeLabel} onChange={(event) => setGradeLabel(event.target.value)} placeholder="例如：七年级" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
        <label className="text-sm">学年<input maxLength={32} value={academicYear} onChange={(event) => setAcademicYear(event.target.value)} placeholder="例如：2026-2027" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
        <div className="flex items-end"><button disabled={busy} className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60">{busy ? '处理中…' : '创建班级'}</button></div>
      </form>

      {loading ? <p className="py-6 text-center text-sm text-muted-foreground">正在读取班级…</p> :
        classes.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">暂无班级，请先创建班级。</p> :
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.2fr)]">
            <div className="space-y-2">
              {classes.map((item) => (
                <button key={item.id} type="button" onClick={() => { setSelected(item.id); void loadMembers(item.id); }} className={'w-full rounded-xl border p-3 text-left transition ' + (selected === item.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50')}>
                  <span className="block font-medium">{item.name}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{item.gradeLabel || '未设置年级'} · {item.academicYear || '未设置学年'}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{item.studentCount} 名学生 · {item.teacherCount} 名教师</span>
                </button>
              ))}
            </div>
            <div className="rounded-xl border border-border p-4">
              {!selected ? <p className="text-sm text-muted-foreground">选择一个班级查看名册。</p> : <>
                <h3 className="font-semibold">班级成员</h3>
                <form onSubmit={addStudent} className="mt-3 flex flex-wrap gap-2">
                  <input required value={membershipId} onChange={(event) => setMembershipId(event.target.value)} placeholder="学校身份同步后的成员编号" className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm" />
                  <button disabled={busy} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60">添加学生</button>
                </form>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">学生账号必须先由学校可信身份系统同步并核验。此编号仅用于选择已核验的学校成员，不是登录凭证，也不会单独授予课堂权限；不会在此创建账号或录入学号等个人信息。</p>
                <div className="mt-4 divide-y divide-border">
                  {members.map((member) => (
                    <div key={member.membershipId} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{member.displayName || '未设置显示名称'} · {member.memberType === 'teacher' ? '教师' : '学生'}</p>
                        <p className="mt-1 break-all text-xs text-muted-foreground">{member.membershipId}</p>
                      </div>
                      <button type="button" disabled={busy} onClick={() => void removeMember(member.membershipId)} className="shrink-0 rounded-lg border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-60">移出班级</button>
                    </div>
                  ))}
                  {members.length === 0 ? <p className="py-4 text-sm text-muted-foreground">当前班级还没有成员。</p> : null}
                </div>
              </>}
            </div>
          </div>}
    </section>
  );
}
