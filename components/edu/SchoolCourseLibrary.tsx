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

export function SchoolCourseLibrary() {
  const [courses, setCourses] = useState<SchoolCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<string, CourseVersion[]>>({});
  const [versionLoading, setVersionLoading] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/edu/courses', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '学校课程库暂时不可用。');
      setCourses(payload.courses as SchoolCourse[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取学校课程库失败。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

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

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">学校教学资源</p>
          <h2 className="mt-1 text-xl font-semibold">学校课程库</h2>
          <p className="mt-1 text-sm text-muted-foreground">按学校隔离课程数据，查看课程版本并继续进入原生课堂编辑。</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          {loading ? '正在刷新…' : '刷新课程库'}
        </button>
      </div>
      {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取学校课程…</p> :
        courses.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">学校课程库暂时没有课程。教师生成并保存的课程会显示在这里。</p> :
          <div className="mt-4 divide-y divide-border">
            {courses.map((course) => (
              <article key={course.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold">{course.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{course.subject} · {course.grade} · {course.durationMinutes} 分钟 · V{course.latestVersion ?? 0}</p>
                    <p className="mt-1 text-xs text-muted-foreground">更新于 {new Date(course.updatedAt).toLocaleString()}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {course.stageId ? <a href={'/classroom/' + encodeURIComponent(course.stageId)} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">打开课堂</a> : null}
                    <button type="button" onClick={() => void toggleVersions(course.id)} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                      {expanded === course.id ? '收起版本' : '版本历史'}
                    </button>
                  </div>
                </div>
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
            ))}
          </div>}
    </section>
  );
}
