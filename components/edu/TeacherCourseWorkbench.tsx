'use client';

import { useState, type FormEvent } from 'react';

type OutlineSection = {
  title: string;
  durationMinutes: number;
  teacherActions: string[];
  studentActivities: string[];
  assessment: string;
};

type OutlineResult = {
  courseTitle: string;
  learningObjectives: string[];
  sections: OutlineSection[];
  teacherReviewNotes: string[];
};

export function TeacherCourseWorkbench() {
  const [subject, setSubject] = useState('科学');
  const [grade, setGrade] = useState('七年级');
  const [topic, setTopic] = useState('');
  const [duration, setDuration] = useState(45);
  const [objectives, setObjectives] = useState('');
  const [studentInteraction, setStudentInteraction] = useState('探究讨论、随堂反馈和小组协作');
  const [constraints, setConstraints] = useState('符合课程标准，注重启发式教学，不以 AI 代替教师讲授和评价');
  const [outline, setOutline] = useState<OutlineResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  function updateObjective(index: number, value: string) {
    setOutline((current) => current
      ? { ...current, learningObjectives: current.learningObjectives.map((item, i) => i === index ? value : item) }
      : current);
  }

  function updateSection(index: number, patch: Partial<OutlineSection>) {
    setOutline((current) => current
      ? { ...current, sections: current.sections.map((section, i) => i === index ? { ...section, ...patch } : section) }
      : current);
  }

  function updateStringList(value: string): string[] {
    return value.split('\n').map((item) => item.trim()).filter(Boolean);
  }

  async function generateOutline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setOutline(null);
    try {
      const response = await fetch('/api/edu/outline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject,
          grade,
          topic,
          durationMinutes: duration,
          learningObjectives: objectives,
          studentInteraction,
          teachingConstraints: constraints,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error?.message || '生成失败，请检查教师账号和学校配置。');
      }
      setOutline(payload.outline as OutlineResult);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '生成失败，请稍后重试。');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <form onSubmit={generateOutline} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-5">
          <h3 className="text-lg font-semibold">创建课程设计</h3>
          <p className="mt-1 text-sm text-muted-foreground">先由教师明确教学要求，再让 AI 提供备课草稿。</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">学科</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} required className="rounded-lg border border-input bg-background px-3 py-2.5" />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">年级</span>
            <input value={grade} onChange={(e) => setGrade(e.target.value)} required className="rounded-lg border border-input bg-background px-3 py-2.5" />
          </label>
        </div>
        <label className="mt-4 grid gap-1.5 text-sm">
          <span className="font-medium">课程主题</span>
          <input value={topic} onChange={(e) => setTopic(e.target.value)} required placeholder="例如：认识身边的生态系统" className="rounded-lg border border-input bg-background px-3 py-2.5" />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm">
          <span className="font-medium">教学目标</span>
          <textarea value={objectives} onChange={(e) => setObjectives(e.target.value)} required rows={4} placeholder="请描述知识、能力、思维方法或素养目标；可粘贴教师已确定的教学目标。" className="resize-y rounded-lg border border-input bg-background px-3 py-2.5" />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm">
          <span className="font-medium">课时长度（分钟）</span>
          <input type="number" min={5} max={240} value={duration} onChange={(e) => setDuration(Number(e.target.value))} required className="rounded-lg border border-input bg-background px-3 py-2.5" />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm">
          <span className="font-medium">学生互动设计</span>
          <textarea value={studentInteraction} onChange={(e) => setStudentInteraction(e.target.value)} rows={2} className="resize-y rounded-lg border border-input bg-background px-3 py-2.5" />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm">
          <span className="font-medium">教师要求与内容边界</span>
          <textarea value={constraints} onChange={(e) => setConstraints(e.target.value)} rows={3} className="resize-y rounded-lg border border-input bg-background px-3 py-2.5" />
        </label>
        {error ? <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
        <button type="submit" disabled={loading} className="mt-5 w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
          {loading ? '正在生成教学设计…' : 'AI 辅助生成教学设计草稿'}
        </button>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">AI 生成内容仅作为教师备课参考，不自动发布、不替代教师审核与教学评价。</p>
      </form>

      <section className="min-h-[520px] rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="border-b border-border pb-4">
          <p className="text-sm font-medium text-primary">教师审核区</p>
          <h3 className="mt-1 text-lg font-semibold">教学设计预览</h3>
          <p className="mt-1 text-sm text-muted-foreground">生成结果由教师把关，确认后再进入后续课程制作流程。</p>
        </div>
        {!outline ? (
          <div className="flex min-h-[400px] flex-col items-center justify-center text-center">
            <div className="mb-4 rounded-2xl bg-primary/10 px-5 py-4 text-2xl text-primary">✦</div>
            <p className="font-medium">等待教师提交课程要求</p>
            <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">右侧将显示 AI 生成的课程目标、教学环节、师生活动与评价建议。教师可以据此进一步修改。</p>
          </div>
        ) : (
          <div className="space-y-5 pt-5">
            <div>
              <label className="grid gap-1.5 text-sm font-semibold">
                <span>课程标题（可编辑）</span>
                <input value={outline.courseTitle} onChange={(e) => setOutline({ ...outline, courseTitle: e.target.value })} className="rounded-lg border border-input bg-background px-3 py-2 text-xl font-semibold" />
              </label>
              <h5 className="mt-4 text-sm font-semibold">学习目标（可编辑）</h5>
              <div className="mt-2 space-y-2">{outline.learningObjectives.map((item, index) => <textarea key={index} rows={2} value={item} onChange={(e) => updateObjective(index, e.target.value)} className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-6" />)}</div>
            </div>
            {outline.sections.map((section, index) => (
              <article key={index} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input aria-label={`第 ${index + 1} 个教学环节名称`} value={section.title} onChange={(e) => updateSection(index, { title: e.target.value })} className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 font-semibold" />
                  <label className="flex items-center gap-1 text-xs text-muted-foreground">时长 <input type="number" min={1} max={240} value={section.durationMinutes} onChange={(e) => updateSection(index, { durationMinutes: Number(e.target.value) })} className="w-16 rounded-md border border-input bg-background px-2 py-1 text-foreground" /> 分钟</label>
                </div>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">教师活动</p>
                <textarea aria-label="教师活动（每行一项）" rows={3} value={section.teacherActions.join('\n')} onChange={(e) => updateSection(index, { teacherActions: updateStringList(e.target.value) })} className="mt-1 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-6" />
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">学生活动（每行一项）</p>
                <textarea aria-label="学生活动（每行一项）" rows={3} value={section.studentActivities.join('\n')} onChange={(e) => updateSection(index, { studentActivities: updateStringList(e.target.value) })} className="mt-1 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-6" />
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">学习评价</p>
                <textarea aria-label="学习评价" rows={2} value={section.assessment} onChange={(e) => updateSection(index, { assessment: e.target.value })} className="mt-1 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-6" />
              </article>
            ))}
            {outline.teacherReviewNotes.length ? <div className="rounded-xl bg-muted/60 p-4"><h5 className="font-semibold">教师审核提示</h5><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6">{outline.teacherReviewNotes.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
            <div className="rounded-lg border border-primary/30 p-3 text-sm leading-6">当前为 AI 教学设计草稿。下一步将接入 OpenMAIC 原生课程编辑器，由教师继续编辑并决定是否用于课堂。</div>
          </div>
        )}
      </section>
    </div>
  );
}
