'use client';

import { useCallback, useEffect, useState } from 'react';

type CourseOption = { courseId: string; title: string; isPublishedToClass: boolean };
type LiveSession = {
  id: string; courseId: string; title: string; status: 'draft'|'live'|'paused'|'ended';
  courseTitle?: string; startedAt?: string | null; createdAt?: string;
  allowForwardSkip?: boolean; allowFreeNavigation?: boolean; requireQuizCompletion?: boolean;
};

const statusText: Record<LiveSession['status'],string> = {
  draft: '待启用', live: '教学安排进行中', paused: '教师组织已暂停', ended: '本次安排已结束',
};

export function TeacherLiveClassroomPanel({classId,courses}:{classId:string;courses:CourseOption[]}) {
  const [sessions,setSessions]=useState<LiveSession[]>([]);
  const [courseId,setCourseId]=useState('');
  const [title,setTitle]=useState('');
  const [allowForwardSkip,setAllowForwardSkip]=useState(true);
  const [allowFreeNavigation,setAllowFreeNavigation]=useState(true);
  const [requireQuizCompletion,setRequireQuizCompletion]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [analytics,setAnalytics]=useState<{sessions:Array<{learningSessionId:string;studentMembershipId:string;courseTitle:string;studentName:string;status:'in_progress'|'completed';startedAt:string;completedAt:string|null;totalDurationSeconds:number;visitedPageCount:number}>;pageSummary:Array<{sceneId:string;sceneTitle:string;learnerCount:number;averageDurationSeconds:number;totalVisits:number;completedCount:number}>;studentPages:Array<{studentName:string;sceneId:string;sceneTitle:string;durationSeconds:number;visitCount:number;firstEnteredAt:string;lastEnteredAt:string;completedAt:string|null;courseTitle:string}>;questionStats:Array<{sceneId:string;questionId:string;attemptCount:number;gradedCount:number;correctCount:number;accuracyPercent:number|null}>;studentOptions:Array<{studentMembershipId:string;studentName:string}>}|null>(null);
  const [analyticsCourseId,setAnalyticsCourseId]=useState('');
  const [analyticsStudentId,setAnalyticsStudentId]=useState('');
  const [analyticsDateFrom,setAnalyticsDateFrom]=useState('');
  const [analyticsDateTo,setAnalyticsDateTo]=useState('');
  const load=useCallback(async()=>{
    const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/classroom-sessions',{cache:'no-store'});
    const payload=await response.json();
    if(!response.ok)throw new Error(payload?.error?.message||'读取课堂状态失败');
    setSessions(payload.sessions??[]);
  },[classId]);
  useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:'读取课堂状态失败'));},[load]);
  async function command(body:Record<string,string|boolean>){
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/classroom-sessions',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),
      });
      const payload=await response.json();
      if(!response.ok)throw new Error(payload?.error?.message||'课堂操作失败');
      await load();
    }catch(e){setError(e instanceof Error?e.message:'课堂操作失败');}
    finally{setBusy(false);}
  }
  const available=courses.filter(c=>c.isPublishedToClass);
  async function loadAnalytics(id:string){
    setAnalyticsCourseId(id);setError('');
    try{
      const query=new URLSearchParams({courseId:id});
      if(analyticsStudentId)query.set('studentMembershipId',analyticsStudentId);
      if(analyticsDateFrom)query.set('dateFrom',analyticsDateFrom);
      if(analyticsDateTo)query.set('dateTo',analyticsDateTo);
      const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/classroom-analytics?'+query.toString(),{cache:'no-store'});
      const payload=await response.json();if(!response.ok)throw new Error(payload?.error?.message||'读取教学记录失败');setAnalytics(payload.data??payload);
    }catch(e){setError(e instanceof Error?e.message:'读取教学记录失败');}
  }
  return <section className="mt-5 rounded-xl border border-border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold">自主学习课堂设置</h3><p className="mt-1 text-xs text-muted-foreground">教师预设课程学习权限，学生自主完成课程；教师可随时查看页面前台停留估算、完成时间和答题统计。停留时间是设备可见状态的近似值，不代表学生注意力。结束本次教学安排不影响学生再次进入已发布课程复习。</p></div>
      <button type="button" disabled={busy} onClick={()=>void load().catch(e=>setError(e instanceof Error?e.message:'刷新失败'))} className="rounded-lg border border-border px-3 py-1.5 text-xs">刷新状态</button>
    </div>
    <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={e=>{e.preventDefault();if(courseId&&title.trim())void command({action:'create',courseId,title:title.trim(),allowForwardSkip,allowFreeNavigation,requireQuizCompletion});}}>
      <select value={courseId} onChange={e=>setCourseId(e.target.value)} required className="rounded-lg border border-border bg-background px-3 py-2 text-sm">
        <option value="">选择已发布课程</option>{available.map(c=><option key={c.courseId} value={c.courseId}>{c.title}</option>)}
      </select>
      <input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={160} placeholder="课堂名称，例如：第3课时" className="rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
      <button disabled={busy||!courseId||!title.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">创建课堂</button>
    </form>
    <div className="mt-3 grid gap-2 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-3">
      <label className="flex items-start gap-2"><input type="checkbox" checked={allowForwardSkip} disabled={!allowFreeNavigation} onChange={e=>setAllowForwardSkip(e.target.checked)} className="mt-1"/>允许跳过中间页面直接前往后续内容</label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={allowFreeNavigation} onChange={e=>{setAllowFreeNavigation(e.target.checked);if(!e.target.checked)setAllowForwardSkip(false);}} className="mt-1"/>允许学生通过目录自由跳转（含返回）</label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={requireQuizCompletion} onChange={e=>setRequireQuizCompletion(e.target.checked)} className="mt-1"/>测验提交后才能继续</label>
    </div>
    <p className="mt-2 text-xs text-muted-foreground">权限在创建课堂时保存；学生可自主安排学习节奏，页面停留和完成情况会分别记录。</p>
    {error?<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>:null}
    <div className="mt-3 space-y-2">
      {sessions.map(s=><article key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 p-3">
        <div><p className="text-sm font-medium">{s.title}</p><p className="mt-1 text-xs text-muted-foreground">{s.courseTitle||'课程'} · {statusText[s.status]} · 学生可自主学习与复习</p><p className="mt-1 text-xs text-muted-foreground">跳过页面：{s.allowForwardSkip?'允许':'禁止'} · 目录自由跳转：{s.allowFreeNavigation?'允许':'禁止'} · 测验门槛：{s.requireQuizCompletion?'必须完成':'不强制'}</p></div>
        <div className="flex flex-wrap gap-2">
          {s.status==='draft'?<button type="button" disabled={busy} onClick={()=>void command({action:'start',sessionId:s.id})} className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground">启用教学安排</button>:null}
          <button type="button" disabled={busy} onClick={()=>void loadAnalytics(s.courseId)} className="rounded-lg border border-border px-3 py-1.5 text-xs">查看教学记录</button>
          {s.status==='live'?<button type="button" disabled={busy} onClick={()=>void command({action:'pause',sessionId:s.id})} className="rounded-lg border border-border px-3 py-1.5 text-xs">暂停教师组织</button>:null}
          {s.status==='paused'?<button type="button" disabled={busy} onClick={()=>void command({action:'resume',sessionId:s.id})} className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground">恢复教师组织</button>:null}
          {['draft','live','paused'].includes(s.status)?<button type="button" disabled={busy} onClick={()=>{if(window.confirm('确定结束本次课堂？'))void command({action:'end',sessionId:s.id});}} className="rounded-lg border border-border px-3 py-1.5 text-xs">结束本次安排</button>:null}
        </div>
      </article>)}
      {sessions.length===0?<p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">还没有课堂场次。先正式发布课程，再创建课堂。</p>:null}
    </div>
    {analyticsCourseId&&analytics?(
      <div className="mt-4 space-y-3 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between"><h4 className="text-sm font-semibold">课程教学记录</h4><button type="button" onClick={()=>{setAnalytics(null);setAnalyticsCourseId('');}} className="text-xs text-muted-foreground">收起</button></div>
        <div className="grid gap-2 rounded-lg bg-muted/40 p-3 sm:grid-cols-4">
          <label className="text-xs">学生
            <select value={analyticsStudentId} onChange={e=>setAnalyticsStudentId(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2">
              <option value="">全部学生</option>{analytics.studentOptions.map(item=><option key={item.studentMembershipId} value={item.studentMembershipId}>{item.studentName||'学生'}</option>)}
            </select>
          </label>
          <label className="text-xs">开始日期
            <input type="date" value={analyticsDateFrom} onChange={e=>setAnalyticsDateFrom(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2"/>
          </label>
          <label className="text-xs">结束日期
            <input type="date" value={analyticsDateTo} onChange={e=>setAnalyticsDateTo(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-2"/>
          </label>
          <button type="button" onClick={()=>void loadAnalytics(analyticsCourseId)} className="self-end rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground">应用筛选</button>
        </div>
        <div><p className="mb-2 text-xs font-semibold">学生学习场次</p>
          <div className="max-h-56 overflow-auto rounded-lg border border-border">
            {analytics.sessions.map(item=><div key={item.learningSessionId} className="border-b border-border px-3 py-2 text-xs">
              <p className="font-medium">{item.studentName||'学生'} · {item.status==='completed'?'已完成':'学习中'}</p>
              <p className="mt-1 text-muted-foreground">开始：{new Date(item.startedAt).toLocaleString()} {item.completedAt?'· 完成：'+new Date(item.completedAt).toLocaleString():''}</p>
              <p className="text-muted-foreground">累计学习 {Math.round(item.totalDurationSeconds/60*10)/10} 分钟 · 已访问 {item.visitedPageCount} 页</p>
            </div>)}
            {!analytics.sessions.length?<p className="p-3 text-xs text-muted-foreground">暂无学习场次。</p>:null}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {analytics.pageSummary.map(page=><div key={page.sceneId} className="rounded-lg bg-muted/40 p-3 text-xs">
            <p className="font-semibold">{page.sceneTitle||'课程页面'} · {page.sceneId}</p>
            <p className="mt-1">学习人数 {page.learnerCount} · 平均前台停留 {Math.round(page.averageDurationSeconds/60*10)/10} 分钟</p>
            <p>访问 {page.totalVisits} 次 · 完成 {page.completedCount} 人次</p>
          </div>)}
        </div>
        <div><p className="mb-2 text-xs font-semibold">测验答题统计</p>
          {analytics.questionStats.length?analytics.questionStats.map(q=><p key={q.sceneId+q.questionId} className="border-b border-border py-2 text-xs">页面 {q.sceneId} · 题目 {q.questionId}：{q.attemptCount} 次作答，已客观评分 {q.gradedCount} 次，正确 {q.correctCount} 次，{q.gradedCount>0?'正确率 '+q.accuracyPercent+'%':'等待教师评阅或主观题评分'}</p>):<p className="text-xs text-muted-foreground">暂无客观题作答统计。</p>}
        </div>
        <div><p className="mb-2 text-xs font-semibold">学生页面学习明细</p>
          <div className="max-h-72 overflow-auto">
            {analytics.studentPages.map((item,index)=><div key={item.studentName+item.sceneId+item.firstEnteredAt+index} className="border-b border-border py-2 text-xs">
              <p className="font-medium">{item.studentName||'学生'} · {item.sceneTitle||'课程页面'}</p>
              <p className="mt-1 text-muted-foreground">前台停留估算 {Math.round(item.durationSeconds/60*10)/10} 分钟 · 访问 {item.visitCount} 次 · {item.completedAt?'已完成':'未完成'}</p>
              <p className="text-muted-foreground">首次进入：{new Date(item.firstEnteredAt).toLocaleString()} · 最近进入：{new Date(item.lastEnteredAt).toLocaleString()} {item.completedAt?'· 完成：'+new Date(item.completedAt).toLocaleString():''}</p>
            </div>)}
            {!analytics.studentPages.length?<p className="text-xs text-muted-foreground">暂无学生学习记录。</p>:null}
          </div>
        </div>
      </div>
    ):null}
  </section>;
}
