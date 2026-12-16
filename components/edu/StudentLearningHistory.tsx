'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Clock3, History, RotateCcw } from 'lucide-react';

type LearningSession = {
  learningSessionId: string;
  courseId: string;
  stageId: string;
  className: string;
  courseTitle: string;
  status: 'in_progress' | 'completed';
  startedAt: string;
  lastActivityAt: string;
  completedAt: string | null;
  totalDurationSeconds: number;
  visitedPageCount: number;
  completedPageCount: number;
  quizAttemptCount: number;
};

function dateText(value: string | null) {
  if (!value) return '进行中';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN');
}
function durationText(seconds: number) {
  const safe = Math.max(0, Number(seconds) || 0);
  return safe < 60 ? safe + ' 秒' : Math.floor(safe / 60) + ' 分钟';
}

export function StudentLearningHistory() {
  const [sessions,setSessions] = useState<LearningSession[]>([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch('/api/edu/student/learning-history',{cache:'no-store'});
      const body = await response.json();
      if(response.status===401){window.location.assign('/edu/login');return;}
      if(!response.ok)throw new Error(body?.error?.message||body?.message||'学习历史暂时无法读取');
      const data=body?.data??body;
      setSessions(Array.isArray(data.sessions)?data.sessions:[]);
    } catch(cause) {
      setError(cause instanceof Error?cause.message:'学习历史加载失败');
    } finally { setLoading(false); }
  },[]);
  useEffect(()=>{void load();},[load]);

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold"><History className="h-5 w-5"/>学习历史与复习</h2>
          <p className="mt-1 text-sm text-muted-foreground">每次进入课程都会单独保存记录；未完成的学习可以接着上次进度继续。</p>
        </div>
        <button type="button" onClick={()=>void load()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">刷新记录</button>
      </div>
      {error?<p role="alert" className="mt-4 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>:null}
      {loading?<p className="py-8 text-center text-sm text-muted-foreground">正在读取学习历史…</p>:sessions.length===0&&!error?(
        <div className="mt-4 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">完成或开始一门课程后，历次学习记录会显示在这里。</div>
      ):(
        <div className="mt-4 space-y-3">
          {sessions.map(item=>(
            <article key={item.learningSessionId} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-medium">{item.courseTitle}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{item.className} · 开始于 {dateText(item.startedAt)}</p>
                </div>
                <span className={'rounded-full px-2.5 py-1 text-xs '+(item.status==='completed'?'bg-muted text-muted-foreground':'bg-primary/10 text-primary')}>
                  {item.status==='completed'?'已完成':'未完成'}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5"/>{durationText(item.totalDurationSeconds)}前台停留</span>
                <span>页面 {item.completedPageCount}/{item.visitedPageCount} 已完成</span>
                <span>测验提交 {item.quizAttemptCount} 次</span>
                <span>{item.completedAt?'完成于 '+dateText(item.completedAt):'最近活动 '+dateText(item.lastActivityAt)}</span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {item.status==='in_progress'?(
                  <Link href={'/edu/student/classroom/'+encodeURIComponent(item.stageId)+'?resumeSessionId='+encodeURIComponent(item.learningSessionId)} className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground">继续上次学习</Link>
                ):null}
                <Link href={'/edu/student/classroom/'+encodeURIComponent(item.stageId)} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted">
                  <RotateCcw className="h-3.5 w-3.5"/>重新开始复习
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
