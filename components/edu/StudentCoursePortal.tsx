'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Clock3, LogOut, RefreshCw } from 'lucide-react';
import { StudentLearningTasks } from '@/components/edu/StudentLearningTasks';
import { StudentLearningHistory } from '@/components/edu/StudentLearningHistory';

type CourseRow = {
  courseId: string;
  stageId: string;
  title: string;
  subject: string;
  grade: string;
  durationMinutes: number;
  classId: string;
  className: string;
  publishedAt: string;
  latestVersion: number | null;
};

type StudentProfile = {
  displayName: string | null;
  schoolName: string;
};

type DisplayCourse = CourseRow & { classNames: string[] };

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

function errorText(payload: Record<string, unknown>, fallback: string): string {
  return typeof payload.error === 'string'
    ? payload.error
    : typeof payload.message === 'string'
      ? payload.message
      : fallback;
}

export function StudentCoursePortal() {
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [identityResponse, coursesResponse] = await Promise.all([
        fetch('/api/edu/student/me', { cache: 'no-store' }),
        fetch('/api/edu/student/courses', { cache: 'no-store' }),
      ]);
      const identityPayload = await readJson(identityResponse);
      const coursesPayload = await readJson(coursesResponse);
      if (identityResponse.status === 401 || coursesResponse.status === 401) {
        window.location.assign('/edu/login');
        return;
      }
      if (!identityResponse.ok) {
        throw new Error(errorText(identityPayload, '学校身份验证失败，请联系学校管理员。'));
      }
      if (!coursesResponse.ok) {
        throw new Error(errorText(coursesPayload, '暂时无法读取已发布课程，请稍后重试。'));
      }

      const student = identityPayload.student as Record<string, unknown> | undefined;
      const rows = coursesPayload.courses;
      setProfile({
        displayName: typeof student?.displayName === 'string' ? student.displayName : null,
        schoolName: typeof student?.schoolName === 'string' ? student.schoolName : '',
      });
      setCourses(Array.isArray(rows) ? rows as CourseRow[] : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载学生课程失败。');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const displayCourses = useMemo(() => {
    const grouped = new Map<string, DisplayCourse>();
    for (const course of courses) {
      const existing = grouped.get(course.courseId);
      if (existing) {
        if (!existing.classNames.includes(course.className)) {
          existing.classNames.push(course.className);
        }
      } else {
        grouped.set(course.courseId, { ...course, classNames: [course.className] });
      }
    }
    return [...grouped.values()];
  }, [courses]);

  async function logout() {
    await fetch('/api/edu/auth/logout', { method: 'POST' }).catch(() => undefined);
    window.location.assign('/edu/login');
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="text-sm font-semibold text-primary">OpenMAIC Edu</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">我的课程</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {profile?.displayName || '学生'}{profile?.schoolName ? ' · ' + profile.schoolName : ''}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            这里只显示学校已审核并正式发布给所在班级的课程。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={'h-4 w-4' + (refreshing ? ' animate-spin' : '')} />
            刷新
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
          >
            <LogOut className="h-4 w-4" />
            退出登录
          </button>
        </div>
      </header>

      <StudentLearningTasks />
      <StudentLearningHistory />

      {error ? (
        <div role="alert" className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="py-20 text-center text-sm text-muted-foreground">正在读取学校已发布课程…</div>
      ) : displayCourses.length === 0 && !error ? (
        <section className="mt-10 rounded-2xl border border-dashed border-border px-6 py-16 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-muted-foreground/60" />
          <h2 className="mt-4 text-lg font-medium">暂时没有已发布课程</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            教师完成课程制作、学校审核并向班级正式发布后，课程会显示在这里。
          </p>
        </section>
      ) : (
        <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayCourses.map((course) => (
            <Link
              key={course.courseId}
              href={'/edu/student/classroom/' + encodeURIComponent(course.stageId)}
              className="group flex min-h-52 flex-col rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/50 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                  {course.subject || '课程'}
                </span>
                <span className="text-xs text-muted-foreground">{course.grade}</span>
              </div>
              <h2 className="mt-4 line-clamp-2 text-lg font-semibold leading-7 group-hover:text-primary">
                {course.title}
              </h2>
              <p className="mt-2 text-xs text-muted-foreground">
                班级：{course.classNames.join('、')}
              </p>
              <div className="mt-auto flex items-center justify-between gap-3 pt-5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Clock3 className="h-3.5 w-3.5" />
                  {course.durationMinutes} 分钟
                </span>
                <span>第 {course.latestVersion || 1} 版</span>
              </div>
              <span className="mt-3 text-sm font-medium text-primary">进入课程 →</span>
            </Link>
          ))}
        </section>
      )}
    </main>
  );
}
