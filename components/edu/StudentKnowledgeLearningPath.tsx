'use client';

import { useEffect, useState } from 'react';
import { LearningPlanExecution } from '@/components/edu/LearningPlanExecution';
import { StudentGrowthArchive } from '@/components/edu/StudentGrowthArchive';

type Student = { studentMembershipId: string; studentName: string | null };
type Node = {
  id: string; nodeCode: string; name: string; nodeType: string;
  evidenceCount: number; answeredCount: number; scoredCount: number;
  correctRate: number | string | null; scoreRate: number | string | null;
  lastEvidenceAt: string | null;
};
type LearningError = {id:string;nodeName:string;nodeCode:string;earnedScore:string|null;totalScore:string|null;isCorrect:boolean|null;occurredAt:string;questionStem:string|null;errorTypeReviewStatus:string;errorTypeName:string|null};
type ErrorTag = {id:string;code:string;name:string;description:string|null};
type PathReport = {
  student: { id: string; studentName: string | null };
  textbookEdition: { subjectName: string; gradeName: string; editionName: string; volumeName: string };
  nodes: Node[];
  prerequisiteGaps: Array<{ nodeId: string; nodeCode: string; nodeName: string; targetNodeName: string; reason: string }>;
  reviewCandidates: Array<{ nodeId: string; nodeCode: string; nodeName: string; scoreRate: number | string; scoredCount: number; answeredCount: number; sampleNote: string }>;
  spacedPracticeCandidates: Array<{nodeId:string;nodeCode:string;nodeName:string;intervalDays:number;lastEvidenceAt:string;latestScoreRate:number|null;latestIsCorrect:boolean|null;rationale:string}>;
  reviewSchedule: Array<{nodeId:string;nodeCode:string;nodeName:string;verifiedEvidenceCount:number;lastEvidenceAt:string;nextReviewAt:string|null;intervalDays:number|null;latestScoreRate:number|null;previousScoreRate:number|null;scoreRateDelta:number|null;latestIsCorrect:boolean|null;rationale:string}>;
  recommendedSequence: Array<{ nodeId: string; nodeCode: string; nodeName: string; stepType: 'prerequisite_check' | 'review_candidate'; reason: string; scoreRate?: number | string | null }>;
  summary: { verifiedEvidenceCount: number; answeredCount: number; nodesWithEvidence: number; lastActivityAt: string | null };
  methodology: Record<string,string>;
};

function localDateAfter(days:number) {
  const date=new Date();date.setDate(date.getDate()+days);
  const year=date.getFullYear(),month=String(date.getMonth()+1).padStart(2,'0'),day=String(date.getDate()).padStart(2,'0');
  return year+'-'+month+'-'+day;
}

function pct(value: number | string | null | undefined) {
  if (value === null || value === undefined) return '暂无有效样本';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(1) + '%' : '暂无有效样本';
}

export function StudentKnowledgeLearningPath({ classId, editionId, courseId }: { classId: string; editionId: string; courseId: string }) {
  const [students,setStudents] = useState<Student[]>([]);
  const [studentId,setStudentId] = useState('');
  const [report,setReport] = useState<PathReport|null>(null);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const [planTitle,setPlanTitle] = useState('个性化知识点复习计划');
  const [planDate,setPlanDate] = useState('');
  const [planNote,setPlanNote] = useState('');
  const [studentTaskNote,setStudentTaskNote] = useState('');
  const [savingPlan,setSavingPlan] = useState(false);
  const [planMessage,setPlanMessage] = useState('');
  const [plans,setPlans] = useState<Array<{id:string;title:string;status:string;publishedAt:string|null;items:Array<{id:string;nodeName:string;nodeCode:string;activityType:string;plannedFor:string|null;status:'planned'|'completed'|'skipped';completionNote:string|null}>}>>([]);
  const [learningErrors,setLearningErrors] = useState<LearningError[]>([]);
  const [errorTags,setErrorTags] = useState<ErrorTag[]>([]);
  const [errorSelections,setErrorSelections] = useState<Record<string,string>>({});
  const [errorSaving,setErrorSaving] = useState('');
  type AiReviewActivity={nodeId:string;nodeCode:string;nodeName:string;title:string;studentInstructions:string;teacherGuidance:string;assessmentPrompt:string;expectedEvidence:string;durationMinutes:number};
  const [aiDraft,setAiDraft]=useState<AiReviewActivity[]>([]);
  const [aiDraftNotes,setAiDraftNotes]=useState<string[]>([]);
  const [aiDraftLoading,setAiDraftLoading]=useState(false);
  const [aiDraftError,setAiDraftError]=useState('');

  useEffect(()=>{
    let active=true;
    setStudents([]);setStudentId('');setReport(null);
    if(!classId)return;
    void fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/knowledge-students',{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取可信学生名单失败');return p.data??p;})
      .then(d=>{if(active){const rows=(d.students??[]) as Student[];setStudents(rows);if(rows.length)setStudentId(rows[0].studentMembershipId);}})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取可信学生名单失败');});
    return ()=>{active=false;};
  },[classId]);

  useEffect(()=>{
    let active=true;
    setReport(null);setAiDraft([]);setAiDraftNotes([]);setAiDraftError('');
    if(!classId||!editionId||!studentId)return;
    setLoading(true);setError('');
    const query=new URLSearchParams({classId,textbookEditionId:editionId,studentMembershipId:studentId});
    void fetch('/api/edu/classes/learning-analytics/knowledge/student?'+query.toString(),{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取学生学情失败');return p.data??p;})
      .then(d=>{if(active)setReport(d as PathReport);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取学生学情失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[classId,editionId,studentId]);

  useEffect(()=>{
    let active=true;
    setPlans([]);
    if(!classId||!studentId)return;
    const qs=new URLSearchParams({studentMembershipId:studentId});
    void fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-plans?'+qs.toString(),{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取学习计划失败');return p.data??p;})
      .then(d=>{if(active)setPlans(d.plans??[]);})
      .catch(e=>{if(active)setPlanMessage(e instanceof Error?e.message:'读取学习计划失败');});
    return ()=>{active=false;};
  },[classId,studentId]);


  useEffect(()=>{
    let active=true;setLearningErrors([]);setErrorTags([]);setErrorSelections({});
    if(!classId||!studentId||!editionId)return;
    const qs=new URLSearchParams({studentMembershipId:studentId,textbookEditionId:editionId});
    void fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-errors?'+qs.toString(),{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取错因证据失败');return p.data??p;})
      .then(d=>{if(active){setLearningErrors(d.evidence??[]);setErrorTags(d.errorTags??[]);}})
      .catch(e=>{if(active)setPlanMessage(e instanceof Error?e.message:'读取错因证据失败');});
    return ()=>{active=false;};
  },[classId,studentId,editionId]);

  async function saveErrorType(evidenceId:string,decision:'confirm'|'reject'){
    setErrorSaving(evidenceId);
    try{
      const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-errors',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({evidenceId,errorTypeTagId:decision==='confirm'?(errorSelections[evidenceId]||null):null,decision})});
      const payload=await response.json();if(!response.ok)throw new Error(payload?.error?.message||'保存错因确认失败');
      const qs=new URLSearchParams({studentMembershipId:studentId,textbookEditionId:editionId});
      const refreshed=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-errors?'+qs.toString(),{cache:'no-store'});
      const data=await refreshed.json();if(refreshed.ok){setLearningErrors(data.data?.evidence??data.evidence??[]);setErrorTags(data.data?.errorTags??data.errorTags??[]);}
    }catch(e){setPlanMessage(e instanceof Error?e.message:'保存错因确认失败');}
    finally{setErrorSaving('');}
  }

  async function generateAiReviewDraft(){
    if(!report||!studentId||!report.recommendedSequence.length)return;
    setAiDraftLoading(true);setAiDraftError('');setAiDraft([]);setAiDraftNotes([]);
    try{
      const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-plans/ai-draft',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          studentMembershipId:studentId,
          textbookEditionId:editionId,
          nodeIds:report.recommendedSequence.slice(0,20).map(step=>step.nodeId),
        }),
      });
      const payload=await response.json();
      if(!response.ok)throw new Error(payload?.error?.message||'AI 复习活动生成失败');
      const data=payload.data??payload;
      setAiDraft(data.activities??[]);
      setAiDraftNotes(data.teacherReviewNotes??[]);
    }catch(e){setAiDraftError(e instanceof Error?e.message:'AI 复习活动生成失败');}
    finally{setAiDraftLoading(false);}
  }

  function updateAiActivity(nodeId:string,field:'studentInstructions'|'teacherGuidance',value:string){
    setAiDraft(current=>current.map(item=>item.nodeId===nodeId?{...item,[field]:value}:item));
  }

  async function createPlan(){
    if(!report||!studentId||!courseId||!report.recommendedSequence.length)return;
    setSavingPlan(true);setPlanMessage('');
    try{
      const items=report.recommendedSequence.map(step=>({
        nodeId:step.nodeId,
        activityType:step.stepType==='prerequisite_check'?'prerequisite_diagnostic':'targeted_review',
        plannedFor:report.spacedPracticeCandidates.find(candidate=>candidate.nodeId===step.nodeId)?localDateAfter(report.spacedPracticeCandidates.find(candidate=>candidate.nodeId===step.nodeId)!.intervalDays):(planDate||null),
        teacherNote:([step.reason,aiDraft.find(activity=>activity.nodeId===step.nodeId)?.teacherGuidance,
          aiDraft.find(activity=>activity.nodeId===step.nodeId)?.assessmentPrompt,
          aiDraft.find(activity=>activity.nodeId===step.nodeId)?.expectedEvidence].filter(Boolean).join('\\n').slice(0,1000)),
        studentNote:(aiDraft.find(activity=>activity.nodeId===step.nodeId)?.studentInstructions||studentTaskNote).slice(0,1000),
      }));
      const response=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-plans',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({studentMembershipId:studentId,courseId,textbookEditionId:editionId,title:planTitle,teacherNote:planNote,items}),
      });
      const payload=await response.json();
      if(!response.ok)throw new Error(payload?.error?.message||'创建学习计划失败');
      setPlanMessage('学习计划已保存，教师可按计划组织诊断和复习。');
      const qs=new URLSearchParams({studentMembershipId:studentId});
      const refreshed=await fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-plans?'+qs.toString(),{cache:'no-store'});
      const data=await refreshed.json();if(refreshed.ok)setPlans(data.data?.plans??data.plans??[]);
    }catch(e){setPlanMessage(e instanceof Error?e.message:'创建学习计划失败');}
    finally{setSavingPlan(false);}
  }

  if(!classId||!editionId)return null;
  return <section className="mt-6 rounded-xl border border-border p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-semibold">学生个体学情与学习路径</h3>
        <p className="mt-1 text-xs text-muted-foreground">学生名单来自学校可信身份映射和当前班级成员关系；只展示教师确认的知识点学习证据。</p></div>
      <label className="text-sm font-medium">学生
        <select value={studentId} onChange={e=>setStudentId(e.target.value)} disabled={!students.length} className="ml-2 min-w-40 rounded-lg border border-border bg-background px-3 py-2">
          <option value="">选择学生</option>{students.map(s=><option key={s.studentMembershipId} value={s.studentMembershipId}>{s.studentName||'学生'}</option>)}
        </select>
      </label>
    </div>
    {error?<p role="alert" className="mt-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>:null}
    {loading?<p className="py-6 text-center text-sm text-muted-foreground">正在整理学生的知识点证据与先修路径…</p>:
      !students.length?<p className="py-6 text-sm text-muted-foreground">当前班级没有可验证身份的有效学生成员。</p>:
      !studentId?<p className="py-6 text-sm text-muted-foreground">请选择学生。</p>:
      !report?<p className="py-6 text-sm text-muted-foreground">暂无可展示的个体学情。</p>:
      <>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="教师确认学习证据" value={String(report.summary.verifiedEvidenceCount)}/>
          <Metric label="有效作答证据" value={String(report.summary.answeredCount)}/>
          <Metric label="有证据知识点" value={String(report.summary.nodesWithEvidence)}/>
          <Metric label="最近学习活动" value={report.summary.lastActivityAt?new Date(report.summary.lastActivityAt).toLocaleDateString():'暂无'}/>
        </div>
        <StudentGrowthArchive classId={classId} editionId={editionId} studentId={studentId}/>
        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">建议学习顺序（教师确认后安排）</h4>
          <p className="mt-1 text-xs text-muted-foreground">先对缺少证据的前置知识进行诊断或补充观察，再处理得分率排序靠前的复习候选；系统不自动判定学生未掌握。</p>
          {report.recommendedSequence.length?<ol className="mt-3 space-y-2">{report.recommendedSequence.map((step,index)=><li key={step.nodeId} className="flex gap-3 rounded-lg bg-muted/30 p-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-background text-xs font-semibold">{index+1}</span>
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{step.nodeName}</span><span className="rounded bg-background px-2 py-0.5 text-[10px] text-muted-foreground">{step.stepType==='prerequisite_check'?'前置知识诊断':'复习候选'}</span>{step.scoreRate!==undefined?<span className="text-xs tabular-nums text-muted-foreground">得分率 {pct(step.scoreRate)}</span>:null}</div><p className="mt-1 text-xs text-muted-foreground">{step.nodeCode} · {step.reason}</p></div>
          </li>)}</ol>:<p className="py-4 text-sm text-muted-foreground">当前没有足够的教师确认得分证据生成顺序。可先安排课堂观察或测验。</p>}
        </div>
        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">间隔复习建议（教师审核）</h4>
          <p className="mt-1 text-xs text-muted-foreground">只依据每个知识点最近一条教师确认的证据提出下一次复习间隔。建议日期将写入教师计划，仍需教师确认并正式发布。</p>
          {report.spacedPracticeCandidates.length?<div className="mt-3 space-y-2">{report.spacedPracticeCandidates.map(item=><div key={item.nodeId} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-muted/30 p-3"><div className="min-w-0"><p className="text-sm font-medium">{item.nodeName} <span className="text-xs font-normal text-muted-foreground">{item.nodeCode}</span></p><p className="mt-1 text-xs text-muted-foreground">{item.rationale}</p><p className="mt-1 text-xs text-muted-foreground">最近证据：{new Date(item.lastEvidenceAt).toLocaleString()} · 最近有效得分率：{item.latestScoreRate===null?'未记录':item.latestScoreRate+'%'}</p></div><span className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs">建议 {item.intervalDays} 天后</span></div>)}</div>:<p className="py-3 text-xs text-muted-foreground">目前没有可用于间隔建议的教师确认学习证据。请先通过测验、作业批阅或课堂观察形成正式证据。</p>}
          <p className="mt-2 text-[11px] text-muted-foreground">当前采用透明的保守规则：错误或得分率低于60%为1天；60%至80%为3天；其余为7天。它是教师排程参考，不是经个体校准的掌握预测。</p>
        </div>

        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">复习执行追踪与前后变化</h4>
          <p className="mt-1 text-xs text-muted-foreground">按知识点汇总教师确认的证据次数、最近证据、建议下次复习日期及最近两次有效得分变化。任务完成/接受不计作学习效果证据。</p>
          {report.reviewSchedule.length?<div className="mt-3 space-y-2">{report.reviewSchedule.map(item=><div key={item.nodeId} className="rounded-lg bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{item.nodeName} <span className="text-xs font-normal text-muted-foreground">{item.nodeCode}</span></span><span className="text-xs text-muted-foreground">{item.verifiedEvidenceCount} 条教师确认记录</span></div>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
              <p className="text-muted-foreground">最近证据：{new Date(item.lastEvidenceAt).toLocaleString()}</p>
              <p className="text-muted-foreground">建议下次复习：{item.nextReviewAt?new Date(item.nextReviewAt).toLocaleDateString():'暂不可计算'}</p>
              <p className="text-muted-foreground">当前间隔：{item.intervalDays===null?'无结果':item.intervalDays+' 天'}</p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">最近有效得分率：{pct(item.latestScoreRate)} · 上一次有效得分率：{pct(item.previousScoreRate)} · 变化：{item.scoreRateDelta===null?'暂无可比样本':(item.scoreRateDelta>0?'+':'')+item.scoreRateDelta+' 个百分点'}</p>
            <p className="mt-1 text-xs text-muted-foreground">{item.rationale}</p>
          </div>)}</div>:<p className="py-3 text-xs text-muted-foreground">目前没有教师确认的知识点证据记录。</p>}
          <p className="mt-2 text-[11px] text-muted-foreground">效果变化只比较最近两条有有效分母的教师确认得分记录；不将不同题目难度视为完全等价，也不据此自动判定掌握。</p>
        </div>

        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">AI 辅助生成复习活动（教师审核）</h4>
          <p className="mt-1 text-xs text-muted-foreground">AI 仅依据当前教材知识点和教师确认的学习证据生成活动草案。不会自动保存、发布或形成学情证据；教师可逐项修改后再写入学习计划。</p>
          <button type="button" onClick={generateAiReviewDraft} disabled={aiDraftLoading||!report.recommendedSequence.length} className="mt-3 rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">{aiDraftLoading?'正在生成活动草案…':'AI 生成复习活动草案'}</button>
          {aiDraftError?<p role="alert" className="mt-2 text-xs text-destructive">{aiDraftError}</p>:null}
          {aiDraftNotes.length?<div className="mt-3 rounded-lg bg-muted/30 p-3"><p className="text-xs font-medium">教师核验提醒</p><ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">{aiDraftNotes.map((note,index)=><li key={index}>{note}</li>)}</ul></div>:null}
          {aiDraft.length?<div className="mt-3 space-y-3">{aiDraft.map(activity=><div key={activity.nodeId} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{activity.nodeName} · {activity.title}</p><span className="text-xs text-muted-foreground">{activity.durationMinutes} 分钟</span></div>
            <label className="mt-2 block text-xs font-medium">学生可见任务说明（可编辑）<textarea value={activity.studentInstructions} onChange={e=>updateAiActivity(activity.nodeId,'studentInstructions',e.target.value)} maxLength={1000} rows={3} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
            <label className="mt-2 block text-xs font-medium">教师组织与指导建议（仅教师可见，可编辑）<textarea value={activity.teacherGuidance} onChange={e=>updateAiActivity(activity.nodeId,'teacherGuidance',e.target.value)} maxLength={1000} rows={3} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
            <p className="mt-2 text-xs text-muted-foreground">教师检查：{activity.assessmentPrompt}</p>
            <p className="mt-1 text-xs text-muted-foreground">预期学习证据：{activity.expectedEvidence}</p>
          </div>)}</div>:null}
        </div>

        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">保存为教师个性化复习计划</h4>
          <p className="mt-1 text-xs text-muted-foreground">将上方建议学习顺序转成班级私有的教师计划；保存前可修改标题、日期和教学备注。系统不会自动向学生派发任务。</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">计划名称<input value={planTitle} onChange={e=>setPlanTitle(e.target.value)} maxLength={160} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
            <label className="text-xs font-medium">计划复习日期<input type="date" value={planDate} onChange={e=>setPlanDate(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
            <label className="text-xs font-medium sm:col-span-2">教师教学备注<textarea value={planNote} onChange={e=>setPlanNote(e.target.value)} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" placeholder="可填写课堂诊断方式、分层要求或注意事项"/></label>
            <label className="text-xs font-medium sm:col-span-2">学生任务说明（学生可见）<textarea value={studentTaskNote} onChange={e=>setStudentTaskNote(e.target.value)} maxLength={1000} rows={2} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" placeholder="例如：请先独立完成课本例题，再写出解题步骤和遇到的困难。"/></label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" onClick={createPlan} disabled={savingPlan||!courseId||!report.recommendedSequence.length} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{savingPlan?'正在保存…':'教师确认并保存学习计划'}</button>{!courseId?<span className="text-xs text-muted-foreground">缺少已发布课程关联，暂不能保存。</span>:null}</div>
          {planMessage?<p role="status" className="mt-2 text-xs text-muted-foreground">{planMessage}</p>:null}
        </div>

        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">学生错因确认</h4>
          <p className="mt-1 text-xs text-muted-foreground">只列出教师确认的错误或部分得分证据。题目标签不会自动成为学生错因；教师选择统一错因标签后才进入正式统计。</p>
          {learningErrors.length?<div className="mt-3 space-y-3">{learningErrors.map(item=><div key={item.id} className="rounded-lg bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{item.nodeName}</span><span className="text-xs text-muted-foreground">{item.isCorrect===false?'客观题判错':'部分得分'}</span></div>
            {item.questionStem?<p className="mt-1 text-xs text-muted-foreground">题目：{item.questionStem}</p>:null}
            <p className="mt-1 text-xs text-muted-foreground">{item.nodeCode} · {item.earnedScore??'—'} / {item.totalScore??'—'} 分 · {new Date(item.occurredAt).toLocaleString()}</p>
            {item.errorTypeReviewStatus==='teacher_verified'?<p className="mt-2 text-xs font-medium">已确认错因：{item.errorTypeName}</p>:
              item.errorTypeReviewStatus==='rejected'?<p className="mt-2 text-xs text-muted-foreground">教师已否决错因归类</p>:
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select value={errorSelections[item.id]??''} onChange={e=>setErrorSelections(prev=>({...prev,[item.id]:e.target.value}))} className="min-w-48 rounded-lg border border-border bg-background px-3 py-2 text-xs">
                  <option value="">选择统一错因标签</option>{errorTags.map(tag=><option key={tag.id} value={tag.id}>{tag.name}（{tag.code}）</option>)}
                </select>
                <button type="button" disabled={!errorSelections[item.id]||errorSaving===item.id} onClick={()=>saveErrorType(item.id,'confirm')} className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">{errorSaving===item.id?'保存中…':'教师确认错因'}</button>
                <button type="button" disabled={errorSaving===item.id} onClick={()=>saveErrorType(item.id,'reject')} className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-50">不适用</button>
              </div>}
          </div>)}</div>:<p className="py-3 text-xs text-muted-foreground">目前没有符合条件的教师确认错误或部分得分证据。</p>}
          {!errorTags.length?<p className="mt-2 text-xs text-muted-foreground">尚未配置并启用统一错因标签字典，需由平台目录管理员维护后才能进行错因归类。</p>:null}
        </div>
        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">已保存的个性化计划</h4>
          {plans.length?<div className="mt-3 space-y-2">{plans.map(plan=><div key={plan.id} className="rounded-lg bg-muted/30 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{plan.title}</span><span className="text-xs text-muted-foreground">{plan.status==='active'?'进行中':plan.status==='completed'?'已完成':plan.status}</span></div><p className="mt-1 text-xs text-muted-foreground">{plan.items.length} 个知识点安排</p><LearningPlanExecution classId={classId} planId={plan.id} items={plan.items} publishedAt={plan.publishedAt} onUpdated={()=>{const qs=new URLSearchParams({studentMembershipId:studentId});void fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/learning-plans?'+qs.toString(),{cache:'no-store'}).then(r=>r.json()).then(d=>setPlans(d.data?.plans??d.plans??[]));}}/></div>)}</div>:<p className="py-3 text-xs text-muted-foreground">该学生目前没有已保存的个性化学习计划。</p>}
        </div>
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg bg-muted/20 p-3">
            <h4 className="font-medium">按得分率排序的复习候选</h4>
            <p className="mt-1 text-xs text-muted-foreground">仅对已有教师确认得分证据的知识点排序；样本少时不作掌握结论。</p>
            {report.reviewCandidates.length?<div className="mt-3 space-y-2">{report.reviewCandidates.map(item=><div key={item.nodeId} className="rounded-lg border border-border bg-background p-3">
              <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{item.nodeName}</span><span className="text-sm font-semibold tabular-nums">{pct(item.scoreRate)}</span></div>
              <p className="mt-1 text-xs text-muted-foreground">{item.nodeCode} · {item.scoredCount} 条有效得分证据 · {item.answeredCount} 条有效作答</p>
              <p className="mt-1 text-xs text-muted-foreground">{item.sampleNote}</p>
            </div>)}</div>:<p className="py-4 text-sm text-muted-foreground">目前没有教师确认的有效得分证据，暂不生成复习排序。</p>}
          </div>
          <div className="rounded-lg bg-muted/20 p-3">
            <h4 className="font-medium">前置知识证据缺口</h4>
            <p className="mt-1 text-xs text-muted-foreground">目标知识点已有证据，但其前置节点尚无教师确认学习证据。</p>
            {report.prerequisiteGaps.length?<div className="mt-3 space-y-2">{report.prerequisiteGaps.map((item,index)=><div key={item.nodeId+'-'+index} className="rounded-lg border border-border bg-background p-3">
              <p className="text-sm font-medium">{item.nodeName}</p><p className="mt-1 text-xs text-muted-foreground">关联目标：{item.targetNodeName} · {item.nodeCode}</p>
              <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>
            </div>)}</div>:<p className="py-4 text-sm text-muted-foreground">暂未发现此类证据缺口；这不代表所有前置知识均已掌握。</p>}
          </div>
        </div>
        <div className="mt-5 overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="p-3">知识点</th><th className="p-3 text-right">确认证据</th><th className="p-3 text-right">有效作答</th><th className="p-3 text-right">正确率</th><th className="p-3 text-right">得分率</th></tr></thead>
            <tbody>{report.nodes.filter(n=>n.nodeType==='knowledge_point'||n.nodeType==='skill'||n.nodeType==='competency').map(n=><tr key={n.id} className="border-t border-border">
              <td className="p-3"><span className="font-medium">{n.name}</span><span className="ml-2 text-xs text-muted-foreground">{n.nodeCode}</span></td>
              <td className="p-3 text-right tabular-nums">{n.evidenceCount}</td><td className="p-3 text-right tabular-nums">{n.answeredCount}</td>
              <td className="p-3 text-right tabular-nums">{pct(n.correctRate)}</td><td className="p-3 text-right tabular-nums">{pct(n.scoreRate)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">说明：无证据表示尚未观察到已确认表现，不作为错误；前置知识缺口是证据缺口，不是能力诊断。复习候选仅按已确认得分率排序，最终教学安排由教师决定。</p>
      </>}
  </section>;
}

function Metric({label,value}:{label:string;value:string}) {
  return <div className="rounded-lg border border-border bg-background p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>;
}
