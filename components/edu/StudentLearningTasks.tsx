'use client';

import { useCallback, useEffect, useState } from 'react';

type Task = {
  planId:string;title:string;publishedAt:string;classId:string;className:string;courseTitle:string;
  itemId:string;sequenceNumber:number;activityType:string;plannedFor:string|null;studentNote:string;
  studentStatus:'planned'|'in_progress'|'submitted';studentResponse:string|null;submittedAt:string|null;reviewStatus:'not_submitted'|'pending'|'returned'|'accepted'|'rejected';teacherFeedback:string|null;reviewedAt:string|null;
  nodeCode:string;nodeName:string;subjectName:string;gradeName:string;editionName:string;
};

export function StudentLearningTasks(){
 const [tasks,setTasks]=useState<Task[]>([]);const [responses,setResponses]=useState<Record<string,string>>({});
 const [loading,setLoading]=useState(true);const [saving,setSaving]=useState('');const [error,setError]=useState('');const [message,setMessage]=useState('');
 const load=useCallback(async()=>{setLoading(true);setError('');try{const r=await fetch('/api/edu/student/learning-tasks',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取学习任务失败');setTasks(p.data?.tasks??p.tasks??[]);}catch(e){setError(e instanceof Error?e.message:'读取学习任务失败');}finally{setLoading(false);}},[]);
 useEffect(()=>{void load();},[load]);
 async function submit(itemId:string){setSaving(itemId);setMessage('');try{const r=await fetch('/api/edu/student/learning-tasks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId,response:responses[itemId]??tasks.find(t=>t.itemId===itemId)?.studentResponse??''})});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'提交反馈失败');setMessage('学习反馈已提交，等待教师查看。');await load();}catch(e){setMessage(e instanceof Error?e.message:'提交反馈失败');}finally{setSaving('');}}
 const grouped=tasks.reduce<Record<string,Task[]>>((acc,t)=>{(acc[t.planId]??=[]).push(t);return acc;},{});
 return <section className="mt-8">
  <div className="flex items-end justify-between gap-3"><div><h2 className="text-xl font-semibold">我的学习任务</h2><p className="mt-1 text-sm text-muted-foreground">这里只显示教师已正式发布给你的个性化学习安排。</p></div><button type="button" onClick={()=>void load()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-50">刷新任务</button></div>
  {error?<p role="alert" className="mt-3 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>:null}
  {loading?<p className="py-8 text-center text-sm text-muted-foreground">正在读取学习任务…</p>:!tasks.length?<div className="mt-4 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">暂时没有教师发布的学习任务。</div>:
   <div className="mt-4 space-y-4">{Object.entries(grouped).map(([planId,items])=><div key={planId} className="rounded-xl border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{items[0].title}</h3><span className="text-xs text-muted-foreground">{items[0].className} · {items[0].courseTitle}</span></div><p className="mt-1 text-xs text-muted-foreground">教材：{items[0].subjectName} · {items[0].gradeName} · {items[0].editionName}</p>
    <ol className="mt-3 space-y-3">{items.map(t=><li key={t.itemId} className="rounded-lg bg-muted/30 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{t.sequenceNumber}. {t.nodeName}</span><span className="text-xs text-muted-foreground">{t.reviewStatus==='accepted'?'教师已确认':t.reviewStatus==='returned'?'需修改后重交':t.reviewStatus==='pending'?'等待教师审核':t.studentStatus==='submitted'?'已提交':t.plannedFor?'计划日期 '+t.plannedFor:'待完成'}</span></div><p className="mt-1 text-xs text-muted-foreground">{t.nodeCode} · {t.activityType==='prerequisite_diagnostic'?'前置知识诊断':t.activityType==='teacher_observation'?'课堂观察':t.activityType==='practice'?'练习':'针对性复习'}</p>{t.studentNote?<p className="mt-2 text-sm">{t.studentNote}</p>:null}
      {t.studentStatus==='submitted'&&t.reviewStatus!=='returned'?<div className="mt-2 rounded-md border border-border bg-background p-3 text-sm"><p className="text-xs text-muted-foreground">{t.reviewStatus==='accepted'?'教师已确认完成':'已提交，等待教师查看'}</p><p className="mt-1 whitespace-pre-wrap">{t.studentResponse}</p>{t.teacherFeedback?<p className="mt-2 border-t border-border pt-2 text-sm"><span className="font-medium">教师反馈：</span>{t.teacherFeedback}</p>:null}</div>:<>{t.reviewStatus==='returned'&&t.teacherFeedback?<p className="mt-2 rounded-md border border-border bg-background p-3 text-sm"><span className="font-medium">教师反馈：</span>{t.teacherFeedback}</p>:null}<textarea value={responses[t.itemId]??t.studentResponse??''} onChange={e=>setResponses(v=>({...v,[t.itemId]:e.target.value}))} rows={3} maxLength={10000} placeholder={t.reviewStatus==='returned'?'根据教师反馈修改后重新提交…':'填写你的练习过程、答案或学习反思…'} className="mt-3 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/><button type="button" disabled={!!saving||!(responses[t.itemId]??t.studentResponse??'').trim()} onClick={()=>void submit(t.itemId)} className="mt-2 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">{saving===t.itemId?'提交中…':t.reviewStatus==='returned'?'重新提交':'提交学习反馈'}</button></>}</li>)}</ol>
   </div>)}</div>}
  {message?<p role="status" className="mt-3 text-xs text-muted-foreground">{message}</p>:null}
 </section>;
}
