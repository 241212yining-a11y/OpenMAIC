'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, Loader2, LogOut } from 'lucide-react';
import { SlideCanvas } from '@openmaic/renderer';
import type { Slide } from '@openmaic/dsl';
import { useResolvedSlide } from '@/components/slide-renderer/use-resolved-slide';

type StudentScene = {
  id: string;
  stageId: string;
  title: string;
  order: number;
  type: string;
  content: Record<string, unknown>;
};

type StudentDocument = {
  stage: { id: string; name: string };
  scenes: StudentScene[];
};

const EMPTY_STUDENT_SLIDE: Slide = {
  id: 'edu-empty-slide',
  viewportSize: 1000,
  viewportRatio: 16 / 9,
  theme: {
    backgroundColor: '#ffffff',
    themeColors: ['#2563eb'],
    fontColor: '#111827',
    fontName: 'Arial',
  },
  elements: [],
};

type StudentClassroomPayload = {
  courseId: string;
  courseTitle: string;
  document: StudentDocument;
};

function SlideScene({ scene }: { scene: StudentScene }) {
  const content = scene.content;
  const canvas = content.type === 'slide' ? content.canvas as Slide : null;
  const resolvedCanvas = useResolvedSlide(canvas ?? EMPTY_STUDENT_SLIDE);
  if (!canvas) {
    return (
      <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 text-center">
        <div>
          <p className="font-medium">本页暂不支持只读展示</p>
          <p className="mt-2 text-sm text-muted-foreground">
            互动课件和项目式学习内容将在完成学生权限及学习记录接口后开放。
          </p>
        </div>
      </div>
    );
  }
  return (
    <div
      className="mx-auto w-full overflow-hidden rounded-xl bg-white shadow-sm"
      style={{ aspectRatio: canvas.viewportRatio || 16 / 9, maxHeight: 'min(72vh, 820px)' }}
    >
      <SlideCanvas slide={resolvedCanvas} chrome={false} />
    </div>
  );
}

function QuizScene({ scene }: { scene: StudentScene }) {
  const content = scene.content;
  const questions = Array.isArray(content.questions) ? content.questions as Array<{
    id: string; type: string; question: string; options?: Array<{ label: string; value: string }>;
  }> : [];
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <p className="text-sm font-medium text-primary">随堂练习预览</p>
        <p className="mt-2 text-sm text-muted-foreground">
          当前页面仅展示题目，不提交答案，也不会向学生暴露标准答案。正式答题与学习记录功能将在下一步接入。
        </p>
      </div>
      {questions.map((question, index) => (
        <article key={question.id} className="rounded-xl border border-border bg-card p-5">
          <p className="text-xs font-medium text-muted-foreground">第 {index + 1} 题</p>
          <h2 className="mt-2 whitespace-pre-wrap font-medium leading-7">{question.question}</h2>
          {Array.isArray(question.options) && question.options.length > 0 ? (
            <ol className="mt-4 space-y-2">
              {question.options.map((option, optionIndex) => (
                <li key={option.value || optionIndex} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                  <span className="mr-2 font-medium text-muted-foreground">
                    {String.fromCharCode(65 + optionIndex)}.
                  </span>
                  {option.label}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">简答题</p>
          )}
        </article>
      ))}
    </div>
  );
}

export function StudentClassroomViewer({ stageId }: { stageId: string }) {
  const router = useRouter();
  const [payload, setPayload] = useState<StudentClassroomPayload | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void fetch('/api/edu/classroom/' + encodeURIComponent(stageId), { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            router.replace('/edu/login');
            return null;
          }
          throw new Error(body?.error?.message || body?.error || '课程暂不可用，可能已被学校撤回。');
        }
        return body as StudentClassroomPayload;
      })
      .then((body) => {
        if (!active || !body) return;
        const scenes = Array.isArray(body.document?.scenes) ? body.document.scenes : [];
        setPayload({
          ...body,
          document: { ...body.document, scenes: [...scenes].sort((a, b) => a.order - b.order) },
        });
        setSelectedIndex(0);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '课程加载失败。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [stageId, router]);

  const scenes = payload?.document.scenes ?? [];
  const scene = scenes[selectedIndex];
  const progress = useMemo(
    () => scenes.length > 0 ? Math.round(((selectedIndex + 1) / scenes.length) * 100) : 0,
    [scenes.length, selectedIndex],
  );

  async function logout() {
    await fetch('/api/edu/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/edu/login');
  }

  return (
    <main className="flex min-h-screen flex-col bg-muted/20">
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <Link href="/edu/student" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> 我的课程
            </Link>
            <h1 className="mt-1 truncate text-base font-semibold">
              {payload?.courseTitle || payload?.document.stage.name || '课程学习'}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted"
          >
            <LogOut className="h-4 w-4" /> 退出
          </button>
        </div>
        {scenes.length > 0 ? (
          <div className="h-1 bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: progress + '%' }} />
          </div>
        ) : null}
      </header>

      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> 正在加载学校发布的课件…
        </div>
      ) : error ? (
        <section className="mx-auto my-16 w-full max-w-xl px-5 text-center">
          <h2 className="text-lg font-semibold">暂时无法进入课程</h2>
          <p role="alert" className="mt-3 text-sm leading-6 text-muted-foreground">{error}</p>
          <Link href="/edu/student" className="mt-6 inline-flex rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
            返回课程列表
          </Link>
        </section>
      ) : scenes.length === 0 ? (
        <section className="mx-auto my-16 max-w-xl px-5 text-center">
          <h2 className="text-lg font-semibold">课程内容正在准备中</h2>
          <p className="mt-2 text-sm text-muted-foreground">请联系任课教师确认课件内容。</p>
        </section>
      ) : (
        <div className="mx-auto grid w-full max-w-7xl flex-1 gap-5 px-4 py-5 lg:grid-cols-[250px_minmax(0,1fr)] lg:px-6">
          <aside className="rounded-xl border border-border bg-card p-3">
            <p className="px-2 py-2 text-xs font-semibold text-muted-foreground">课程目录</p>
            <nav className="space-y-1" aria-label="课程场景">
              {scenes.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={selectedIndex === index ? 'page' : undefined}
                  onClick={() => setSelectedIndex(index)}
                  className={
                    'w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ' +
                    (selectedIndex === index ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')
                  }
                >
                  <span className="mr-2 text-xs opacity-70">{index + 1}.</span>
                  <span className="line-clamp-2">{item.title || '未命名环节'}</span>
                </button>
              ))}
            </nav>
          </aside>

          <section className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">第 {selectedIndex + 1} / {scenes.length} 页</p>
                <h2 className="mt-1 text-xl font-semibold">{scene?.title || '课程内容'}</h2>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() => setSelectedIndex((index) => Math.max(0, index - 1))}
                  className="rounded-lg border border-border p-2 hover:bg-muted disabled:opacity-40"
                  aria-label="上一页"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= scenes.length - 1}
                  onClick={() => setSelectedIndex((index) => Math.min(scenes.length - 1, index + 1))}
                  className="rounded-lg border border-border p-2 hover:bg-muted disabled:opacity-40"
                  aria-label="下一页"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            </div>
            {scene?.type === 'slide' ? <SlideScene scene={scene} /> : null}
            {scene?.type === 'quiz' ? <QuizScene scene={scene} /> : null}
            {scene && scene.type !== 'slide' && scene.type !== 'quiz' ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
                该环节暂未开放学生端展示，请联系任课教师。
              </div>
            ) : null}
          </section>
        </div>
      )}
    </main>
  );
}
