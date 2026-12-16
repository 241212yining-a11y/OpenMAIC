'use client';

import { useEffect, useState } from 'react';

type Student = { studentMembershipId: string; studentName: string | null };
type Node = {
  id: string; nodeCode: string; name: string; nodeType: string;
  evidenceCount: number; answeredCount: number; scoredCount: number;
  correctRate: number | string | null; scoreRate: number | string | null;
  lastEvidenceAt: string | null;
};
type PathReport = {
  student: { id: string; studentName: string | null };
  textbookEdition: { subjectName: string; gradeName: string; editionName: string; volumeName: string };
  nodes: Node[];
  prerequisiteGaps: Array<{ nodeId: string; nodeCode: string; nodeName: string; targetNodeName: string; reason: string }>;
  reviewCandidates: Array<{ nodeId: string; nodeCode: string; nodeName: string; scoreRate: number | string; scoredCount: number; answeredCount: number; sampleNote: string }>;
  recommendedSequence: Array<{ nodeId: string; nodeCode: string; nodeName: string; stepType: 'prerequisite_check' | 'review_candidate'; reason: string; scoreRate?: number | string | null }>;
  summary: { verifiedEvidenceCount: number; answeredCount: number; nodesWithEvidence: number; lastActivityAt: string | null };
  methodology: Record<string,string>;
};

function pct(value: number | string | null | undefined) {
  if (value === null || value === undefined) return '暂无有效样本';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(1) + '%' : '暂无有效样本';
}

export function StudentKnowledgeLearningPath({ classId, editionId }: { classId: string; editionId: string }) {
  const [students,setStudents] = useState<Student[]>([]);
  const [studentId,setStudentId] = useState('');
  const [report,setReport] = useState<PathReport|null>(null);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');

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
    setReport(null);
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
        <div className="mt-5 rounded-lg border border-border p-3">
          <h4 className="font-medium">建议学习顺序（教师确认后安排）</h4>
          <p className="mt-1 text-xs text-muted-foreground">先对缺少证据的前置知识进行诊断或补充观察，再处理得分率排序靠前的复习候选；系统不自动判定学生未掌握。</p>
          {report.recommendedSequence.length?<ol className="mt-3 space-y-2">{report.recommendedSequence.map((step,index)=><li key={step.nodeId} className="flex gap-3 rounded-lg bg-muted/30 p-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-background text-xs font-semibold">{index+1}</span>
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{step.nodeName}</span><span className="rounded bg-background px-2 py-0.5 text-[10px] text-muted-foreground">{step.stepType==='prerequisite_check'?'前置知识诊断':'复习候选'}</span>{step.scoreRate!==undefined?<span className="text-xs tabular-nums text-muted-foreground">得分率 {pct(step.scoreRate)}</span>:null}</div><p className="mt-1 text-xs text-muted-foreground">{step.nodeCode} · {step.reason}</p></div>
          </li>)}</ol>:<p className="py-4 text-sm text-muted-foreground">当前没有足够的教师确认得分证据生成顺序。可先安排课堂观察或测验。</p>}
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
