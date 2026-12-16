'use client';

import { StudentKnowledgeLearningPath } from '@/components/edu/StudentKnowledgeLearningPath';
import { useEffect, useMemo, useState, type ReactElement } from 'react';

type SchoolClass={id:string;name:string;gradeLabel:string|null};
type Edition={textbookEditionId:string;courseId:string;subjectName:string;gradeName:string;editionName:string;publisherName:string;textbookName:string;volumeName:string;courseTitle:string};
type NodeRow={id:string;nodeCode:string;parentNodeId:string|null;nodeType:string;name:string;description:string|null;sortOrder:number;verifiedEvidenceCount:number;answeredCount:number;correctRate:number|string|null;scoredEvidenceCount:number;averageScoreRate:number|string|null;coveredStudents:number;provisionalEvidenceCount:number};
type Edge={fromNodeId:string;toNodeId:string;relationType:string;fromNodeCode:string;fromNodeName:string;toNodeCode:string;toNodeName:string};
type Report={textbookEdition:Record<string,string>;nodes:NodeRow[];relations:Edge[];summary:{activeStudentCount:number;studentsWithVerifiedEvidence:number;studentEvidenceCoveragePercent:number|string|null;verifiedEvidenceCount:number;answeredEvidenceCount:number;nodesWithVerifiedEvidence:number;activeNodeCount:number};methodology:Record<string,string>};

function number(value:number|string|null|undefined){if(value===null||value===undefined)return '—';const n=Number(value);return Number.isFinite(n)?n.toLocaleString(): '—';}
function percent(value:number|string|null|undefined){if(value===null||value===undefined)return '暂无有效样本';const n=Number(value);return Number.isFinite(n)?n.toFixed(1)+'%':'暂无有效样本';}
function nodeLabel(type:string){const labels:Record<string,string>={unit:'单元',chapter:'章节',section:'小节',knowledge_point:'知识点',skill:'技能',competency:'能力'};return labels[type]??type;}

export function ClassKnowledgeGraphAnalytics(){
  const [classes,setClasses]=useState<SchoolClass[]>([]);
  const [classId,setClassId]=useState('');
  const [editions,setEditions]=useState<Edition[]>([]);
  const [editionId,setEditionId]=useState('');
  const [courseId,setCourseId]=useState('');
  const [report,setReport]=useState<Report|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');

  useEffect(()=>{
    let active=true;
    void fetch('/api/edu/classes',{cache:'no-store'}).then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取班级失败');return p.classes??p.data?.classes??[];})
      .then(rows=>{if(active){setClasses(rows);if(rows.length)setClassId(rows[0].id);}})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取班级失败');});
    return ()=>{active=false;};
  },[]);

  useEffect(()=>{
    let active=true;
    setEditions([]);setEditionId('');setCourseId('');setReport(null);
    if(!classId)return;
    setLoading(true);setError('');
    void fetch('/api/edu/classes/'+encodeURIComponent(classId)+'/knowledge-catalog',{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取教材目录失败');return p.data??p;})
      .then(d=>{if(active){const rows=(d.editions??[]) as Edition[];setEditions(rows);if(rows.length){setEditionId(rows[0].textbookEditionId);setCourseId(rows[0].courseId);}}})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取教材目录失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[classId]);

  useEffect(()=>{
    let active=true;
    setReport(null);
    if(!classId||!editionId)return;
    setLoading(true);setError('');
    const qs=new URLSearchParams({classId,textbookEditionId:editionId});
    void fetch('/api/edu/classes/learning-analytics/knowledge?'+qs.toString(),{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取知识图谱学情失败');return p.data??p;})
      .then(d=>{if(active)setReport(d as Report);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取知识图谱学情失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[classId,editionId]);

  const roots=useMemo(()=>{
    if(!report)return [];
    const children=new Map<string|null,NodeRow[]>();
    for(const n of report.nodes){const key=n.parentNodeId??null;const arr=children.get(key)??[];arr.push(n);children.set(key,arr);}
    const render=(parent:string|null,depth:number):ReactElement[]=>{
      return (children.get(parent)??[]).map(n=><div key={n.id}>
        <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_5rem] items-center gap-2 border-b border-border/60 py-2 text-sm" style={{paddingLeft:Math.min(depth,6)*16}}>
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="truncate font-medium">{n.name}</span><span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{nodeLabel(n.nodeType)}</span></div><p className="truncate text-[11px] text-muted-foreground">{n.nodeCode}</p></div>
          <span className="text-right tabular-nums">{number(n.answeredCount)}</span>
          <span className="text-right tabular-nums">{percent(n.correctRate)}</span>
          <span className="text-right tabular-nums">{percent(n.averageScoreRate)}</span>
          <span className="text-right tabular-nums">{number(n.coveredStudents)}</span>
        </div>
        {render(n.id,depth+1)}
      </div>);
    };
    return render(null,0);
  },[report]);

  return <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
    <div className="border-b border-border pb-4">
      <p className="text-sm font-medium text-primary">教材版本 · 知识节点 · 学习证据</p>
      <h2 className="mt-1 text-xl font-semibold">知识图谱学情分析</h2>
      <p className="mt-1 text-sm text-muted-foreground">按已发布课程绑定的教材版本查看知识树、先修关系和教师确认的学习证据。未作答不会计为错误，证据覆盖率不等于知识掌握率。</p>
    </div>
    {error?<p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>:null}
    <div className="mt-5 flex flex-wrap gap-4">
      <label className="text-sm font-medium">班级
        <select value={classId} onChange={e=>setClassId(e.target.value)} className="ml-2 min-w-44 rounded-lg border border-border bg-background px-3 py-2">
          <option value="">请选择班级</option>{classes.map(c=><option key={c.id} value={c.id}>{c.name}{c.gradeLabel?' · '+c.gradeLabel:''}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium">教材版本
        <select value={editionId&&courseId?editionId+"|"+courseId:""} onChange={e=>{const [nextEdition,nextCourse]=e.target.value.split("|");setEditionId(nextEdition??"");setCourseId(nextCourse??"");}} disabled={!editions.length} className="ml-2 min-w-56 max-w-full rounded-lg border border-border bg-background px-3 py-2">
          <option value="">请选择教材版本</option>{editions.map((e,i)=><option key={e.textbookEditionId+"-"+e.courseId} value={e.textbookEditionId+"|"+e.courseId}>{e.subjectName} · {e.gradeName} · {e.editionName}{e.volumeName?' · '+e.volumeName:''}（{e.courseTitle}）</option>)}
        </select>
      </label>
    </div>
    {loading?<p className="py-8 text-center text-sm text-muted-foreground">正在读取教材知识图谱与学习证据…</p>:
      !classId?<p className="py-8 text-center text-sm text-muted-foreground">请先创建或选择班级。</p>:
      editions.length===0?<p className="py-8 text-center text-sm text-muted-foreground">该班级暂无已发布且绑定教材版本的课程。请先完成课程发布和教材版本绑定。</p>:
      !report?<p className="py-8 text-center text-sm text-muted-foreground">当前教材版本暂无可用分析数据。</p>:
      <>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <Metric label="教材知识节点" value={number(report.summary.activeNodeCount)}/>
          <Metric label="已有确认证据节点" value={number(report.summary.nodesWithVerifiedEvidence)}/>
          <Metric label="已确认学习证据" value={number(report.summary.verifiedEvidenceCount)}/>
          <Metric label="有效作答证据" value={number(report.summary.answeredEvidenceCount)}/>
          <Metric label="有证据学生" value={number(report.summary.studentsWithVerifiedEvidence)+' / '+number(report.summary.activeStudentCount)}/>
          <Metric label="学生证据覆盖率" value={percent(report.summary.studentEvidenceCoveragePercent)}/>
        </div>
        <div className="mt-6 rounded-xl border border-border p-4">
          <h3 className="font-semibold">教材知识树</h3>
          <p className="mt-1 text-xs text-muted-foreground">正确率只按 is_correct 非空的教师确认作答计算；得分率只按有正分值分母的教师确认记录计算。无有效分母显示“暂无有效样本”；学生覆盖人数仅表示存在已确认证据。</p>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_5rem] gap-2 border-b border-border pb-2 text-xs font-medium text-muted-foreground"><span>知识节点</span><span className="text-right">有效作答</span><span className="text-right">正确率</span><span className="text-right">得分率</span><span className="text-right">学生覆盖</span></div>
          {roots.length?roots:<p className="py-6 text-sm text-muted-foreground">该教材版本尚无已导入的知识节点。</p>}
        </div>
        <div className="mt-6 rounded-xl border border-border p-4">
          <h3 className="font-semibold">知识点关系</h3>
          <p className="mt-1 text-xs text-muted-foreground">先修关系用于识别学习路径；关联、拓展和包含关系保留独立类型，不自动推断因果。</p>
          {report.relations.length?<div className="mt-3 max-h-64 space-y-2 overflow-auto">{report.relations.map((edge,i)=><div key={i} className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">{edge.fromNodeName}</span><span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">{({prerequisite:'先修',related:'关联',extends:'拓展',contains:'包含'} as Record<string,string>)[edge.relationType]??edge.relationType}</span><span className="font-medium">{edge.toNodeName}</span></div>)}</div>:<p className="py-5 text-sm text-muted-foreground">该教材版本尚未导入知识点关系边。</p>}
        </div>
        <StudentKnowledgeLearningPath classId={classId} editionId={editionId} courseId={courseId}/>
        <p className="mt-4 text-xs text-muted-foreground">分析口径：仅统计 teacher_verified 学习证据；AI/第三方建议与 provisional 证据不进入正式正确率。当前不输出推断性“掌握率”，需要更多有效作答与教师确认后再作教学判断。</p>
      </>}
  </section>;
}

function Metric({label,value}:{label:string;value:string}) {
  return <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>;
}
