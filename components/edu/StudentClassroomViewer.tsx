'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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

type PaceSettings = { allowForwardSkip: boolean; allowFreeNavigation: boolean; requireQuizCompletion: boolean };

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
            项目式学习环节暂未开放学生端运行；请联系任课教师确认该环节安排。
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

function InteractiveScene({ scene }: { scene: StudentScene }) {
  const html=typeof scene.content.html==='string'?scene.content.html:'';
  const rawUrl=typeof scene.content.url==='string'?scene.content.url:'';
  const url=/^https?:\/\//i.test(rawUrl)?rawUrl:'';
  if(!html&&!url)return <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">互动内容暂不可用。</div>;
  return <div className="mx-auto w-full overflow-hidden rounded-xl border border-border bg-white shadow-sm" style={{height:'min(72vh,820px)'}}>
    <iframe
      title={scene.title||'互动学习内容'}
      src={html?'about:blank':url}
      srcDoc={html||undefined}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      className="h-full w-full border-0"
    />
  </div>;
}

function QuizScene({ scene, stageId, learningSessionId, onSubmitted }: { scene: StudentScene; stageId: string; learningSessionId: string; onSubmitted: () => void }) {
  const content = scene.content;
  const questions = Array.isArray(content.questions) ? content.questions as Array<{
    id: string;
    type: string;
    question: string;
    options?: Array<{ label: string; value: string }>;
  }> : [];
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    objectiveResults: Array<{ questionId: string; status: 'correct' | 'incorrect'; earned: number }>;
    objectiveEarned: number;
    objectiveTotal: number;
    needsTeacherReview: boolean;
  } | null>(null);

  function updateMultiple(questionId: string, value: string, checked: boolean) {
    setAnswers((current) => {
      const selected = Array.isArray(current[questionId]) ? current[questionId] as string[] : [];
      const next = checked
        ? [...selected.filter((item) => item !== value), value]
        : selected.filter((item) => item !== value);
      return { ...current, [questionId]: next };
    });
    setResult(null);
  }

  async function submit() {
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/edu/classroom/' + encodeURIComponent(stageId) + '/quiz-attempts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ sceneId: scene.id, attemptId, answers, learningSessionId }),
      });
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body?.error?.message || body?.message || body?.error || '提交失败，请稍后重试。');
      }
      const payload = body?.data ?? body;
      setResult({
        objectiveResults: Array.isArray(payload.objectiveResults) ? payload.objectiveResults : [],
        objectiveEarned: Number(payload.objectiveEarned ?? 0),
        objectiveTotal: Number(payload.objectiveTotal ?? 0),
        needsTeacherReview: payload.needsTeacherReview === true,
      });
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '提交失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <p className="text-sm font-medium text-primary">随堂测验</p>
        <p className="mt-2 text-sm text-muted-foreground">
          答案由学校课堂服务端核验。客观题提交后显示得分，简答题由教师后续评阅。
        </p>
      </div>
      {questions.map((question, index) => {
        const selected = answers[question.id];
        const questionResult = result?.objectiveResults.find((item) => item.questionId === question.id);
        return (
          <article key={question.id} className="rounded-xl border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-medium text-muted-foreground">第 {index + 1} 题</p>
              {questionResult ? (
                <span className={questionResult.status === 'correct' ? 'text-xs font-medium text-emerald-700' : 'text-xs font-medium text-muted-foreground'}>
                  {questionResult.status === 'correct' ? '回答正确' : '需要订正'}
                </span>
              ) : null}
            </div>
            <h2 className="mt-2 whitespace-pre-wrap font-medium leading-7">{question.question}</h2>
            {question.type === 'short_answer' ? (
              <textarea
                value={typeof selected === 'string' ? selected : ''}
                onChange={(event) => {
                  setAnswers((current) => ({ ...current, [question.id]: event.target.value }));
                  setResult(null);
                }}
                rows={4}
                maxLength={4000}
                placeholder="请输入你的答案"
                disabled={Boolean(result) || submitting}
                className="mt-4 w-full rounded-lg border border-border bg-background p-3 text-sm outline-none focus:border-primary"
              />
            ) : (
              <div className="mt-4 space-y-2">
                {(question.options ?? []).map((option, optionIndex) => {
                  const multiple = question.type === 'multiple';
                  const checked = multiple
                    ? Array.isArray(selected) && selected.includes(option.value)
                    : selected === option.value;
                  return (
                    <label key={option.value || optionIndex} className="flex cursor-pointer items-start gap-3 rounded-lg bg-muted/50 px-3 py-3 text-sm hover:bg-muted">
                      <input
                        type={multiple ? 'checkbox' : 'radio'}
                        name={'edu-quiz-' + scene.id + '-' + question.id}
                        checked={checked}
                        disabled={Boolean(result) || submitting}
                        onChange={(event) => {
                          if (multiple) updateMultiple(question.id, option.value, event.target.checked);
                          else {
                            setAnswers((current) => ({ ...current, [question.id]: option.value }));
                            setResult(null);
                          }
                        }}
                        className="mt-0.5"
                      />
                      <span className="mr-1 font-medium text-muted-foreground">{String.fromCharCode(65 + optionIndex)}.</span>
                      <span>{option.label}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </article>
        );
      })}
      {error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}
      {result ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="font-semibold">提交成功</p>
          {result.objectiveTotal > 0 ? (
            <p className="mt-2 text-sm">客观题得分：{result.objectiveEarned} / {result.objectiveTotal}</p>
          ) : null}
          {result.needsTeacherReview ? (
            <p className="mt-2 text-sm text-muted-foreground">简答题已提交，等待教师评阅。系统不会自动公布标准答案。</p>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">本次客观题结果已记录。</p>
          )}
          <button
            type="button"
            onClick={() => {
              setAnswers({});
              setAttemptId(crypto.randomUUID());
              setResult(null);
              setError('');
            }}
            className="mt-4 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted"
          >
            再做一次
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting || questions.length === 0}
          className="rounded-lg bg-primary px-5 py-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? '正在提交…' : '提交测验'}
        </button>
      )}
    </div>
  );
}
export function StudentClassroomViewer({ stageId }: { stageId: string }) {
  const router = useRouter();
  const [payload, setPayload] = useState<StudentClassroomPayload | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [learningSessionId, setLearningSessionId] = useState('');
  const [paceSettings, setPaceSettings] = useState<PaceSettings>({allowForwardSkip:true,allowFreeNavigation:true,requireQuizCompletion:false});
  const [completedQuizScenes, setCompletedQuizScenes] = useState<string[]>([]);
  const startRequested = useRef(false);

  useEffect(() => {
    let active = true;
    startRequested.current = false;
    setPayload(null);
    setLearningSessionId('');
    setCompletedQuizScenes([]);
    setPaceSettings({allowForwardSkip:true,allowFreeNavigation:true,requireQuizCompletion:false});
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

  useEffect(() => {
    if (!payload || startRequested.current) return;
    let active=true;
    startRequested.current = true;
    void fetch('/api/edu/classroom/' + encodeURIComponent(stageId) + '/learning-progress', {
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(new URLSearchParams(window.location.search).get('resumeSessionId')?{action:'resume',learningSessionId:new URLSearchParams(window.location.search).get('resumeSessionId')}:{action:'start'}),
    }).then(async response => {
      const body=await response.json();
      if(!response.ok)throw new Error(body?.error?.message||'学习记录初始化失败');
      const data=body?.data??body;
      if(!active)return;
      setLearningSessionId(data.learningSession?.id||'');
      setPaceSettings(data.settings||{allowForwardSkip:true,allowFreeNavigation:true,requireQuizCompletion:false});
      if(Array.isArray(data.completedSceneIds))setCompletedQuizScenes(data.completedSceneIds);
      if(typeof data.resumeSceneId==='string'){
        const resumeIndex=(payload?.document.scenes??[]).findIndex(item=>item.id===data.resumeSceneId);
        if(resumeIndex>=0)setSelectedIndex(resumeIndex);
      }
    }).catch(cause=>{if(active)setError(cause instanceof Error?cause.message:'学习记录初始化失败');});
    return ()=>{active=false;};
  },[payload,stageId]);

  const scenes = payload?.document.scenes ?? [];
  const scene = scenes[selectedIndex];

  useEffect(() => {
    if(!learningSessionId||!scene)return;
    const send=async(action:'enter'|'heartbeat')=>{
      await fetch('/api/edu/classroom/'+encodeURIComponent(stageId)+'/learning-progress',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({action,learningSessionId,sceneId:scene.id}),
      }).catch(()=>undefined);
    };
    void send('enter');
    const timer=window.setInterval(()=>{
      if(document.visibilityState==='visible')void send('heartbeat');
    },15000);
    return ()=>{window.clearInterval(timer);if(document.visibilityState==='visible')void send('heartbeat');};
  },[learningSessionId,scene?.id,stageId]);

  async function completeCurrentScene(){
    if(!learningSessionId||!scene)return false;
    if(scene.type==='quiz'&&!completedQuizScenes.includes(scene.id))return false;
    const response=await fetch('/api/edu/classroom/'+encodeURIComponent(stageId)+'/learning-progress',{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
      body:JSON.stringify({action:'complete',learningSessionId,sceneId:scene.id}),
    });
    return response.ok;
  }
  async function completeQuizScene(sceneId:string){
    if(!learningSessionId)return;
    const response=await fetch('/api/edu/classroom/'+encodeURIComponent(stageId)+'/learning-progress',{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
      body:JSON.stringify({action:'complete',learningSessionId,sceneId}),
    });
    if(response.ok)setCompletedQuizScenes(current=>current.includes(sceneId)?current:[...current,sceneId]);
  }
  async function navigateTo(index:number){
    if(index<0||index>=scenes.length||index===selectedIndex)return;
    if(index<selectedIndex&&!paceSettings.allowFreeNavigation)return;
    if(index>selectedIndex&&scene?.type==='quiz'&&paceSettings.requireQuizCompletion&&!completedQuizScenes.includes(scene.id))return;
    if(index>selectedIndex+1&&!paceSettings.allowForwardSkip)return;
    if(index>selectedIndex&&!paceSettings.allowForwardSkip){
      if(scene?.type==='quiz'&&paceSettings.requireQuizCompletion&&!completedQuizScenes.includes(scene.id))return;
      if(scene?.type!=='quiz'||completedQuizScenes.includes(scene.id))await completeCurrentScene();
    }else if(index>selectedIndex&&scene?.type!=='quiz'){
      await completeCurrentScene();
    }
    setSelectedIndex(index);
  }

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
                  disabled={!paceSettings.allowFreeNavigation || (!paceSettings.allowForwardSkip && index > selectedIndex + 1) || (paceSettings.requireQuizCompletion && scene?.type === 'quiz' && !completedQuizScenes.includes(scene.id) && index > selectedIndex)}
                  onClick={() => void navigateTo(index)}
                  className={
                    'w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ' +
                    (selectedIndex === index ? 'bg-primary text-primary-foreground' : 'hover:bg-muted') + ((!paceSettings.allowFreeNavigation || (!paceSettings.allowForwardSkip && index > selectedIndex + 1) || (paceSettings.requireQuizCompletion && scene?.type === 'quiz' && !completedQuizScenes.includes(scene.id) && index > selectedIndex)) ? ' cursor-not-allowed opacity-40' : '')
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
                  disabled={selectedIndex <= 0 || !paceSettings.allowFreeNavigation}
                  onClick={() => void navigateTo(selectedIndex - 1)}
                  className="rounded-lg border border-border p-2 hover:bg-muted disabled:opacity-40"
                  aria-label="上一页"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= scenes.length - 1 || (paceSettings.requireQuizCompletion && scene?.type === 'quiz' && !completedQuizScenes.includes(scene.id))}
                  onClick={() => void navigateTo(selectedIndex + 1)}
                  className="rounded-lg border border-border p-2 hover:bg-muted disabled:opacity-40"
                  aria-label="下一页"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            </div>
            {scene?.type === 'slide' ? <SlideScene scene={scene} /> : null}
            {scene?.type === 'interactive' ? <InteractiveScene scene={scene} /> : null}
            {scene?.type === 'quiz' && learningSessionId ? <QuizScene scene={scene} stageId={stageId} learningSessionId={learningSessionId} onSubmitted={()=>void completeQuizScene(scene.id)} /> : null}
            {selectedIndex===scenes.length-1&&learningSessionId?(
              <button type="button" onClick={()=>void (async()=>{
                const sceneDone=await completeCurrentScene();
                if(scene?.type==='quiz'&&paceSettings.requireQuizCompletion&&!sceneDone)return;
                const response=await fetch('/api/edu/classroom/'+encodeURIComponent(stageId)+'/learning-progress',{
                  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
                  body:JSON.stringify({action:'finish',learningSessionId}),
                });
                if(response.ok)router.push('/edu/student');
              })()}
                className="mt-5 rounded-lg bg-primary px-5 py-3 text-sm font-medium text-primary-foreground">完成本次学习</button>
            ):null}
            {scene && scene.type !== 'slide' && scene.type !== 'quiz' && scene.type !== 'interactive' ? (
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
