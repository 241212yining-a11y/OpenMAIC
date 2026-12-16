'use client';

import { useEffect,useState } from 'react';

type EventRow={eventType:'course_session'|'verified_evidence';eventId:string;occurredAt:string;title:string;detail:string;scoreRate:number|string|null;isCorrect:boolean|null;nodeCode:string|null;nodeName:string|null;status:string};
type TrendRow={nodeId:string;nodeCode:string;nodeName:string;sequenceNumber:number|string;occurredAt:string;isCorrect:boolean|null;scoreRate:number|string|null;evidenceCount:number|string};
type Report={student:{studentName:string|null};timeline:EventRow[];nodeTrends:TrendRow[];summary:{learningSessionCount:number;completedSessionCount:number;totalDurationSeconds:number;lastActivityAt:string|null};methodology:Record<string,string>};
function pct(value:number|string|null){if(value===null)return '暂无有效得分';const n=Number(value);return Number.isFinite(n)?n.toFixed(1)+'%':'暂无有效得分';}

export function StudentGrowthArchive({classId,editionId,studentId}:{classId:string;editionId:string;studentId:string}){
  const [report,setReport]=useState<Report|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;setReport(null);setError('');
    if(!classId||!editionId||!studentId)return;
    setLoading(true);
    const qs=new URLSearchParams({classId,textbookEditionId:editionId,studentMembershipId:studentId});
    void fetch('/api/edu/classes/learning-analytics/growth?'+qs.toString(),{cache:'no-store'})
      .then(async r=>{const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取学生成长档案失败');return p.data??p;})
      .then(d=>{if(active)setReport(d as Report);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'读取学生成长档案失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[classId,editionId,studentId]);
  if(!classId||!editionId||!studentId)return null;
  return <section className="mt-5 rounded-xl border border-border p-4">
    <div><h4 className="font-semibold">学生成长时间轴与知识点变化</h4><p className="mt-1 text-xs text-muted-foreground">将课程学习过程与教师确认的知识点证据放在同一时间线上，帮助教师观察学习与复习前后的表现变化。</p></div>
    {loading?<p className="py-5 text-sm text-muted-foreground">正在整理成长记录…</p>:null}
    {error?<p role="alert" className="mt-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>:null}
    {report?<>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Metric label="课程学习场次" value={String(report.summary.learningSessionCount)}/>
        <Metric label="完成场次" value={String(report.summary.completedSessionCount)}/>
        <Metric label="累计前台停留估算" value={Math.round(report.summary.totalDurationSeconds/60)+' 分钟'}/>
      </div>
      <div className="mt-4">
        <h5 className="text-sm font-semibold">成长时间轴</h5>
        {report.timeline.length?<div className="mt-2 max-h-96 space-y-2 overflow-auto">
          {report.timeline.map(item=><article key={item.eventType+item.eventId} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{item.title||'学习记录'}</span><span className="text-xs text-muted-foreground">{new Date(item.occurredAt).toLocaleString()}</span></div>
            <p className="mt-1 text-xs text-muted-foreground">{item.eventType==='course_session'?'课程过程':'知识点证据'} · {item.detail}</p>
            {item.nodeCode?<p className="mt-1 text-xs">{item.nodeName}（{item.nodeCode}）{item.isCorrect===null?'':' · '+(item.isCorrect?'正确':'错误')} · 得分率 {pct(item.scoreRate)}</p>:null}
          </article>)}
        </div>:<p className="py-4 text-sm text-muted-foreground">暂无课程学习或教师确认的知识点记录。</p>}
      </div>
      <div className="mt-5">
        <h5 className="text-sm font-semibold">知识点历次证据变化</h5>
        <p className="mt-1 text-xs text-muted-foreground">仅展示教师确认的证据。得分率变化不对不同试卷难度作标准化，不直接等同于能力提升。</p>
        {report.nodeTrends.length?<div className="mt-2 max-h-80 overflow-auto rounded-lg border border-border">
          {report.nodeTrends.map(item=><div key={item.nodeId+'-'+item.sequenceNumber} className="grid grid-cols-[minmax(0,1fr)_5rem_7rem] gap-2 border-b border-border px-3 py-2 text-xs">
            <div><p className="font-medium">{item.nodeName}</p><p className="text-muted-foreground">{item.nodeCode} · 第 {item.sequenceNumber} 条证据</p></div>
            <span className="text-right tabular-nums">{pct(item.scoreRate)}</span>
            <span className="text-right text-muted-foreground">{new Date(item.occurredAt).toLocaleDateString()}</span>
          </div>)}
        </div>:<p className="py-4 text-sm text-muted-foreground">当前教材版本尚无该学生的教师确认知识点证据。</p>}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">口径：课程时间是前台可见时长估算；知识点趋势只采用 teacher_verified 证据。缺少记录不表示未掌握。</p>
    </>:null}
  </section>;
}

function Metric({label,value}:{label:string;value:string}){
  return <div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>;
}
