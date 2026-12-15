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

type NativeRunSnapshot = {
  id: string;
  state: string;
  stageId: string | null;
  outline: { revision: number } | null;
  error: { message?: string } | null;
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
  const [nativeGenerating, setNativeGenerating] = useState(false);
  const [nativeStatus, setNativeStatus] = useState('');
  const [nativeStageId, setNativeStageId] = useState<string | null>(null);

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
    setNativeStatus('');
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

  async function saveNativeCourseToSchoolLibrary(stageId: string) {
    if (!outline) return;
    setNativeStatus('正在保存课程到学校课程库…');
    const response = await fetch('/api/edu/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stageId,
        title: outline.courseTitle,
        subject,
        grade,
        durationMinutes: duration,
        outline: {
          courseTitle: outline.courseTitle,
          learningObjectives: outline.learningObjectives,
          sections: outline.sections,
        },
      }),
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error?.message || '原生课堂已生成，但保存到学校课程库失败。请确认已执行学校课程库数据库迁移。');
    }
    setNativeStatus('课程已保存到学校课程库（版本 V' + payload.versionNumber + '），正在打开原生课堂…');
    window.location.assign('/classroom/' + encodeURIComponent(stageId));
  }

  async function continueInNativeClassroom() {
    if (!outline) return;
    setNativeGenerating(true);
    setError('');
    setNativeStageId(null);
    setNativeStatus('正在将教师审核后的教学设计提交到 OpenMAIC 原生课程引擎…');
    try {
      const startResponse = await fetch('/api/edu/generation-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject,
          grade,
          topic,
          durationMinutes: duration,
          studentInteraction,
          teachingConstraints: constraints,
          courseTitle: outline.courseTitle,
          learningObjectives: outline.learningObjectives,
          sections: outline.sections,
        }),
      });
      const startPayload = await startResponse.json();
      if (!startResponse.ok) {
        throw new Error(startPayload?.error?.message || '无法启动原生课程生成，请检查学校身份和模型配置。');
      }
      const runId = startPayload?.run?.id as string | undefined;
      if (!runId) throw new Error('原生课程引擎未返回有效任务编号。');

      let outlineConfirmed = false;
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const statusResponse = await fetch(`/api/generation-runs/${encodeURIComponent(runId)}`, {
          cache: 'no-store',
        });
        const statusPayload = await statusResponse.json();
        if (!statusResponse.ok) {
          throw new Error(statusPayload?.error?.message || '读取原生课程生成状态失败。');
        }
        const run = statusPayload?.run as NativeRunSnapshot | undefined;
        if (!run) throw new Error('原生课程引擎返回了空任务状态。');

        if (!outlineConfirmed && run.state === 'awaiting_outline_confirmation' && run.outline) {
          setNativeStatus('正在由原生课程引擎接收教师审核版教学大纲…');
          const nativeOutlines = outline.sections.map((section, index) => {
            const quizSection = /练习|测验|检测|小测|作答|评价|反馈/.test(
              `${section.title} ${section.assessment} ${section.studentActivities.join(' ')}`,
            );
            return {
              id: `edu-${runId}-${index + 1}`,
              type: quizSection ? 'quiz' : 'slide',
              title: section.title,
              description: `教师教学环节：${section.title}。教师活动：${section.teacherActions.join('；')}。学生活动：${section.studentActivities.join('；')}。学习评价：${section.assessment}`,
              keyPoints: [
                ...section.teacherActions.map((item) => `教师：${item}`),
                ...section.studentActivities.map((item) => `学生：${item}`),
                `学习评价：${section.assessment}`,
              ].slice(0, 12),
              teachingObjective: outline.learningObjectives.join('；'),
              estimatedDuration: section.durationMinutes * 60,
              ...(quizSection
                ? {
                    quizConfig: {
                      questionCount: 3,
                      difficulty: 'medium',
                      questionTypes: ['single', 'multiple', 'text'],
                    },
                  }
                : {}),
              order: index + 1,
            };
          });
          const confirmResponse = await fetch(`/api/generation-runs/${encodeURIComponent(runId)}/confirm-outline`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              commandId: `edu-confirm-${runId}`,
              outlineRevision: run.outline.revision,
              outlines: nativeOutlines,
            }),
          });
          const confirmPayload = await confirmResponse.json();
          if (!confirmResponse.ok) {
            throw new Error(confirmPayload?.error?.message || '教师审核版大纲提交失败，请重试。');
          }
          outlineConfirmed = true;
          setNativeStatus('教师大纲已确认，OpenMAIC 正在生成原生课堂页面与互动内容…');
        }

        if (run.stageId) {
          setNativeStageId(run.stageId);
          await saveNativeCourseToSchoolLibrary(run.stageId);
          return;
        }
        if (run.state === 'paused' || run.state === 'ended') {
          throw new Error(run.error?.message || '原生课程生成已暂停，请返回工作台查看任务状态。');
        }
        if (run.state === 'completed') {
          throw new Error('课程生成已结束，但未返回课堂编号，请从工作台课程列表打开。');
        }
        if (attempt % 5 === 0) {
          setNativeStatus(
            run.state === 'awaiting_outline_confirmation'
              ? '等待教师大纲确认流程…'
              : 'OpenMAIC 正在生成原生课程，请稍候…',
          );
        }
      }
      throw new Error('原生课程生成时间较长，任务仍可能在后台继续。请前往 OpenMAIC 工作台查看生成进度。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '进入原生课程失败，请稍后重试。');
    } finally {
      setNativeGenerating(false);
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
        <button type="submit" disabled={loading || nativeGenerating} className="mt-5 w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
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
            <div className="rounded-lg border border-primary/30 p-3 text-sm leading-6">教师审核确认后，系统会把已审定的教学环节传入 OpenMAIC 原生生成引擎，生成正式课堂页面；不会自动发布给学生。</div>
            {nativeStatus ? <p aria-live="polite" className="rounded-lg bg-muted p-3 text-sm leading-6">{nativeStatus}</p> : null}
            {nativeStageId ? <button type="button" onClick={() => { void saveNativeCourseToSchoolLibrary(nativeStageId).catch((cause) => setError(cause instanceof Error ? cause.message : "保存学校课程库失败。")); }} disabled={nativeGenerating} className="w-full rounded-lg border border-primary px-4 py-3 text-sm font-semibold text-primary transition hover:bg-primary/5 disabled:opacity-60">重试保存到学校课程库</button> : null}
            <button type="button" onClick={continueInNativeClassroom} disabled={nativeGenerating || Boolean(nativeStageId)} className="w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
              {nativeGenerating ? '正在创建原生课堂…' : '确认教学设计并生成 OpenMAIC 原生课堂'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
