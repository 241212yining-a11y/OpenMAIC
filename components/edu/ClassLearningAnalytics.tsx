'use client';

import { useCallback, useEffect, useState } from 'react';

type SchoolClass = { id: string; name: string; gradeLabel: string | null };
type Analytics = {
  class: { id: string; name: string; gradeLabel: string | null; academicYear: string | null };
  summary: { attemptCount: number; pendingReviewCount: number; gradedCount: number; averagePercent: number | string | null; activeStudentCount: number };
  students: Array<{ studentName: string | null; attemptCount: number; pendingReviewCount: number; averagePercent: number | string | null; lastActivityAt: string | null }>;
  courses: Array<{ courseTitle: string; attemptCount: number; gradedCount: number; averagePercent: number | string | null }>;
  trend: Array<{ day: string; attemptCount: number; averagePercent: number | string | null }>;
};

function percent(value: number | string | null | undefined) {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(1) + '%' : '—';
}

export function ClassLearningAnalytics() {
  const [classes,setClasses] = useState<SchoolClass[]>([]);
  const [classId,setClassId] = useState('');
  const [data,setData] = useState<Analytics | null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');

  const loadClasses = useCallback(async () => {
    const response=await fetch('/api/edu/classes',{cache:'no-store'});
    const payload=await response.json();
    if(!response.ok) throw new Error(payload?.error?.message || '读取班级失败');
    const rows=(payload.classes ?? []) as SchoolClass[];
    setClasses(rows);
    if(!classId && rows.length) setClassId(rows[0].id);
  },[classId]);

  const loadAnalytics = useCallback(async (id:string) => {
    if(!id) { setData(null); return; }
    const response=await fetch('/api/edu/classes/'+encodeURIComponent(id)+'/learning-analytics',{cache:'no-store'});
    const payload=await response.json();
    if(!response.ok) throw new Error(payload?.error?.message || '读取学习分析失败');
    setData(payload);
  },[]);

  useEffect(()=>{
    let active=true;
    setLoading(true);
    void loadClasses().catch(cause=>{if(active)setError(cause instanceof Error?cause.message:'读取班级失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[loadClasses]);

  useEffect(()=>{
    let active=true;
    if(!classId){setData(null);return;}
    setLoading(true);setError('');
    void loadAnalytics(classId).catch(cause=>{if(active)setError(cause instanceof Error?cause.message:'读取学习分析失败');})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[classId,loadAnalytics]);

  const maxAttempts=Math.max(1,...(data?.trend.map(item=>Number(item.attemptCount)) ?? [1]));

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-primary">数据驱动的教学反馈</p>
          <h2 className="mt-1 text-xl font-semibold">班级学习分析</h2>
          <p className="mt-1 text-sm text-muted-foreground">基于已提交测验与教师确认成绩，帮助教师识别需要关注的学生和课程。</p>
        </div>
        <button type="button" onClick={()=>{setLoading(true);void loadAnalytics(classId).catch(cause=>setError(cause instanceof Error?cause.message:'刷新失败')).finally(()=>setLoading(false));}} disabled={loading||!classId} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60">
          刷新分析
        </button>
      </div>

      {error?<p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>:null}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium">选择班级
          <select value={classId} onChange={event=>setClassId(event.target.value)} className="ml-3 min-w-48 rounded-lg border border-border bg-background px-3 py-2">
            <option value="">请选择班级</option>
            {classes.map(item=><option key={item.id} value={item.id}>{item.name}{item.gradeLabel?' · '+item.gradeLabel:''}</option>)}
          </select>
        </label>
        {data?.class.academicYear?<span className="text-sm text-muted-foreground">{data.class.academicYear}</span>:null}
      </div>

      {loading?<p className="py-10 text-center text-sm text-muted-foreground">正在汇总学习记录…</p>:
        !classId?<p className="py-10 text-center text-sm text-muted-foreground">请先创建或选择班级。</p>:
        !data?<p className="py-10 text-center text-sm text-muted-foreground">暂无可展示的数据。</p>:
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Metric label="班级学生" value={data.summary.activeStudentCount}/>
            <Metric label="测验提交" value={data.summary.attemptCount}/>
            <Metric label="待教师评阅" value={data.summary.pendingReviewCount}/>
            <Metric label="已形成正式成绩" value={data.summary.gradedCount}/>
            <Metric label="正式成绩平均分" value={percent(data.summary.averagePercent)}/>
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-border p-4">
              <h3 className="font-semibold">学生学习情况</h3>
              <p className="mt-1 text-xs text-muted-foreground">按正式成绩平均百分比由低到高排列；未完成评阅的答卷不计入平均分。</p>
              {data.students.length===0?<p className="py-6 text-sm text-muted-foreground">班级尚未关联学生。</p>:
                <div className="mt-3 max-h-96 space-y-3 overflow-auto">
                  {data.students.map((student,index)=><div key={index} className="rounded-lg bg-muted/30 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium">{student.studentName||'学生'}</span>
                      <span className="text-sm font-semibold tabular-nums">{percent(student.averagePercent)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>{student.attemptCount} 次提交</span>
                      <span>{student.pendingReviewCount} 份待评阅</span>
                      <span>最近学习：{student.lastActivityAt?new Date(student.lastActivityAt).toLocaleDateString():'暂无'}</span>
                    </div>
                  </div>)}
                </div>}
            </div>

            <div className="rounded-xl border border-border p-4">
              <h3 className="font-semibold">课程学习情况</h3>
              <p className="mt-1 text-xs text-muted-foreground">按课程汇总测验次数和已确认成绩。</p>
              {data.courses.length===0?<p className="py-6 text-sm text-muted-foreground">暂无课程测验记录。</p>:
                <div className="mt-3 space-y-3">
                  {data.courses.map((course,index)=><div key={index} className="rounded-lg bg-muted/30 p-3">
                    <div className="flex items-center justify-between gap-3"><span className="font-medium">{course.courseTitle}</span><span className="text-sm font-semibold">{percent(course.averagePercent)}</span></div>
                    <p className="mt-1 text-xs text-muted-foreground">{course.attemptCount} 次提交 · {course.gradedCount} 份已评分</p>
                  </div>)}
                </div>}
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-border p-4">
            <h3 className="font-semibold">近 30 天测验活动</h3>
            <p className="mt-1 text-xs text-muted-foreground">柱形表示每日提交次数；平均分仅统计已形成正式成绩的答卷。</p>
            {data.trend.length===0?<p className="py-6 text-sm text-muted-foreground">近 30 天暂无测验活动。</p>:
              <div className="mt-4 space-y-2">
                {data.trend.map(item=><div key={item.day} className="grid grid-cols-[6rem_1fr_5rem] items-center gap-3 text-xs">
                  <span className="text-muted-foreground">{item.day}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:(Number(item.attemptCount)/maxAttempts*100)+'%'}}/></div>
                  <span className="text-right tabular-nums">{item.attemptCount} 次 · {percent(item.averagePercent)}</span>
                </div>)}
              </div>}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">说明：当前分析基于测验学习记录，不代表完整课堂参与度或知识点掌握度。待评阅答卷不纳入正式成绩统计。</p>
        </>}
    </section>
  );
}

function Metric({label,value}:{label:string;value:string|number}) {
  return <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>;
}
