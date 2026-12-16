'use client';

import { useState } from 'react';

type PlanItem = {
  id: string;
  nodeName: string;
  nodeCode: string;
  activityType: string;
  plannedFor: string | null;
  status: 'planned' | 'completed' | 'skipped';
  completionNote: string | null;
  studentStatus?: 'planned' | 'in_progress' | 'submitted';
  studentResponse?: string | null;
  studentSubmittedAt?: string | null;
  reviewStatus?: 'not_submitted' | 'pending' | 'returned' | 'accepted' | 'rejected';
  teacherFeedback?: string | null;
};

export function LearningPlanExecution({
  classId,
  planId,
  items,
  publishedAt,
  onUpdated,
}: {
  classId: string;
  planId: string;
  items: PlanItem[];
  publishedAt?: string | null;
  onUpdated: () => void;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState('');
  const [message, setMessage] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, string>>({});

  async function publishPlan() {
    setPublishing(true);
    setMessage('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/learning-plans/' + encodeURIComponent(planId) + '/publish', { method: 'POST' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '发布学习任务失败');
      setMessage('已正式发布给学生。');
      onUpdated();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '发布学习任务失败');
    } finally {
      setPublishing(false);
    }
  }

  async function review(itemId: string, decision: 'accepted' | 'returned') {
    setSaving(itemId);
    setMessage('');
    try {
      const response = await fetch('/api/edu/classes/' + encodeURIComponent(classId) + '/learning-plans/' + encodeURIComponent(planId) + '/items/' + encodeURIComponent(itemId) + '/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, feedback: reviewFeedback[itemId] ?? '' }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '审核学生反馈失败');
      setMessage(decision === 'accepted' ? '已确认该任务反馈。' : '已退回学生修改。');
      onUpdated();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '审核学生反馈失败');
    } finally { setSaving(''); }
  }

  async function record(itemId: string, status: 'completed' | 'skipped') {
    setSaving(itemId);
    setMessage('');
    try {
      const response = await fetch(
        '/api/edu/classes/' + encodeURIComponent(classId) +
          '/learning-plans/' + encodeURIComponent(planId) +
          '/items/' + encodeURIComponent(itemId),
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, completionNote: notes[itemId] ?? '' }),
        },
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || '记录计划执行情况失败');
      setMessage(status === 'completed' ? '已记录完成。' : '已记录跳过。');
      onUpdated();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '记录计划执行情况失败');
    } finally {
      setSaving('');
    }
  }

  return (
    <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{publishedAt ? '已于 ' + new Date(publishedAt).toLocaleString() + ' 发布给学生' : '尚未发布，学生暂不可见'}</span>
      {!publishedAt ? <button type="button" disabled={publishing || !items.length} onClick={() => void publishPlan()} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">{publishing ? '发布中…' : '正式发布给学生'}</button> : null}
    </div>
    <div className="mt-3 space-y-2">
      {items.map((item) => (
        <div key={item.id} className="rounded-lg border border-border bg-background p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium">
              {item.nodeName} · {item.activityType === 'prerequisite_diagnostic' ? '前置诊断' : item.activityType === 'teacher_observation' ? '教师观察' : item.activityType === 'practice' ? '练习' : '针对性复习'}
              {item.plannedFor ? ' · ' + item.plannedFor : ''}
            </span>
            <span className="text-xs text-muted-foreground">
              {item.status === 'planned' ? '待执行' : item.status === 'completed' ? '已完成' : '已跳过'}
            </span>
          </div>
          {item.studentStatus === 'submitted' ? (
            <div className="mt-2 rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-xs font-medium">学生已提交反馈{item.studentSubmittedAt ? ' · ' + new Date(item.studentSubmittedAt).toLocaleString() : ''}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{item.studentResponse}</p>
            </div>
          ) : null}
          {item.studentStatus === 'submitted' && item.reviewStatus !== 'accepted' ? (
            <div className="mt-2 rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-xs font-medium">{item.reviewStatus === 'returned' ? '学生已重新提交/待审核' : '学生提交待审核'}</p>
              {item.teacherFeedback ? <p className="mt-1 text-xs text-muted-foreground">上次反馈：{item.teacherFeedback}</p> : null}
              <textarea value={reviewFeedback[item.id] ?? ''} onChange={(event) => setReviewFeedback((current) => ({ ...current, [item.id]: event.target.value }))} maxLength={3000} rows={2} className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs" placeholder="填写给学生的反馈；退回修改时必须填写" />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={!!saving} onClick={() => void review(item.id, 'accepted')} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">{saving === item.id ? '保存中…' : '确认任务完成'}</button>
                <button type="button" disabled={!!saving || !(reviewFeedback[item.id] ?? '').trim()} onClick={() => void review(item.id, 'returned')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">退回修改</button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">确认任务完成仅记录教师审核结果，不自动生成分数、错因或知识掌握证据。</p>
            </div>
          ) : item.reviewStatus === 'accepted' ? <p className="mt-2 text-xs text-muted-foreground">教师已确认该任务反馈。</p> : null}
          {item.status === 'planned' ? (
            <>
              <textarea
                value={notes[item.id] ?? ''}
                onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                maxLength={2000}
                rows={2}
                className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                placeholder="执行反馈（可选）：课堂表现、诊断结果或后续安排"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={!!saving} onClick={() => void record(item.id, 'completed')} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  {saving === item.id ? '保存中…' : '标记完成'}
                </button>
                <button type="button" disabled={!!saving} onClick={() => void record(item.id, 'skipped')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">
                  标记跳过
                </button>
              </div>
            </>
          ) : item.completionNote ? (
            <p className="mt-2 text-xs text-muted-foreground">执行反馈：{item.completionNote}</p>
          ) : null}
        </div>
      ))}
      {message ? <p role="status" className="text-xs text-muted-foreground">{message}</p> : null}
    </div>
    </>
  );
}
