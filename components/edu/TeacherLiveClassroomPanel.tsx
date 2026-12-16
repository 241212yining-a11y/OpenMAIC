'use client';

import { useCallback, useEffect, useState } from 'react';

type CourseOption = { courseId: string; title: string; isPublishedToClass: boolean };
type LiveSession = {
  id: string; courseId: string; title: string; status: 'draft'|'live'|'paused'|'ended';
  courseTitle?: string; startedAt?: string | null; createdAt?: string;
};

const statusText: Record<LiveSession['status'],string> = {
  draft: '待开课', live: '正在上课', paused: '课堂已暂停', ended: '已结束',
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
  return <section className="mt-5 rounded-xl border border-border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold">自主学习课堂设置</h3><p className="mt-1 text-xs text-muted-foreground">教师设置学生翻页与测验权限；学生按自己的节奏学习，教师查看页面与答题记录。</p></div>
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
      <label className="flex items-start gap-2"><input type="checkbox" checked={allowForwardSkip} onChange={e=>setAllowForwardSkip(e.target.checked)} className="mt-1"/>允许学生快进到未完成页面</label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={allowFreeNavigation} onChange={e=>setAllowFreeNavigation(e.target.checked)} className="mt-1"/>允许学生自由翻页和返回</label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={requireQuizCompletion} onChange={e=>setRequireQuizCompletion(e.target.checked)} className="mt-1"/>测验提交后才能继续</label>
    </div>
    <p className="mt-2 text-xs text-muted-foreground">权限在创建课堂时保存；学生可自主安排学习节奏，页面停留和完成情况会分别记录。</p>
    {error?<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>:null}
    <div className="mt-3 space-y-2">
      {sessions.map(s=><article key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 p-3">
        <div><p className="text-sm font-medium">{s.title}</p><p className="mt-1 text-xs text-muted-foreground">{s.courseTitle||'课程'} · {statusText[s.status]}</p></div>
        <div className="flex flex-wrap gap-2">
          {s.status==='draft'?<button type="button" disabled={busy} onClick={()=>void command({action:'start',sessionId:s.id})} className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground">开始上课</button>:null}
          {s.status==='live'?<button type="button" disabled={busy} onClick={()=>void command({action:'pause',sessionId:s.id})} className="rounded-lg border border-border px-3 py-1.5 text-xs">暂停</button>:null}
          {s.status==='paused'?<button type="button" disabled={busy} onClick={()=>void command({action:'resume',sessionId:s.id})} className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground">恢复上课</button>:null}
          {['draft','live','paused'].includes(s.status)?<button type="button" disabled={busy} onClick={()=>{if(window.confirm('确定结束本次课堂？'))void command({action:'end',sessionId:s.id});}} className="rounded-lg border border-border px-3 py-1.5 text-xs">结束课堂</button>:null}
        </div>
      </article>)}
      {sessions.length===0?<p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">还没有课堂场次。先正式发布课程，再创建课堂。</p>:null}
    </div>
  </section>;
}
