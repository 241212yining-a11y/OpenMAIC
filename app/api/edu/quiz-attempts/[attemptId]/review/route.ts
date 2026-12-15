import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { sameOriginRequest } from '@/lib/server/edu/managed-accounts';
import type { QuizQuestion } from '@/lib/types/stage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
  return globalThis.__openmaicEduPool;
}
type School = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };
async function schoolFor(principal: OwnerPrincipal): Promise<School | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const r = await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return r.rows.length === 1 ? r.rows[0] : null;
}
type Params = { params: Promise<{ attemptId: string }> };
const schema = z.object({
  questionScores: z.record(z.string().min(1).max(160), z.number().finite().min(0).max(1000)),
  feedback: z.string().trim().max(4000).optional().default(''),
});
const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function POST(request: Request, { params }: Params) {
  const { attemptId } = await params;
  if (!validId(attemptId)) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());

  return withRequestOwner(request, async (principal,headers) => {
    const body = await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed = schema.safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT',400,'评阅内容格式无效',headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);

      const found = await getPool().query<{
        id:string; organization_id:string; class_id:string; course_id:string; stage_id:string;
        scene_id:string; owner_id:string; review_status:string; objective_earned:string;
        objective_total:string; answers:Record<string,string|string[]>;
      }>(
        `SELECT a.id,a.organization_id,a.class_id,a.course_id,a.stage_id,a.scene_id,
                owner.upstream_user_id AS owner_id,a.review_status,a.objective_earned,
                a.objective_total,a.answers
           FROM edu_student_quiz_attempts a
           JOIN edu_classes cls ON cls.organization_id=a.organization_id AND cls.id=a.class_id
           JOIN edu_courses c ON c.organization_id=a.organization_id AND c.id=a.course_id
           JOIN edu_memberships owner ON owner.organization_id=c.organization_id AND owner.id=c.owner_membership_id
          WHERE a.organization_id=$1 AND a.id=$2 AND cls.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm
               WHERE cm.organization_id=a.organization_id AND cm.class_id=a.class_id
                 AND cm.membership_id=$4 AND cm.member_type='teacher'
            ))
          LIMIT 1`,
        [school.organization_id,attemptId,school.role,school.id]);
      const attempt = found.rows[0];
      if (!attempt) return ownerNotFound(headers);
      if (attempt.review_status !== 'pending') return ownerApiError('ATTEMPT_ALREADY_REVIEWED',409,'该答卷已完成评阅，不能重复覆盖',headers);

      const document = await (await getOwnerScopedDocumentStore(attempt.owner_id)).loadDocument(attempt.stage_id);
      const scene = document?.scenes.find(item => item.id===attempt.scene_id && item.type==='quiz' && item.content.type==='quiz');
      if (!scene) return ownerNotFound(headers);
      const questions = scene.content.questions as QuizQuestion[];
      const shortQuestions = questions.filter(q => q.type==='short_answer');
      const shortIds = new Set(shortQuestions.map(q=>q.id));
      if (shortQuestions.length===0 || Object.keys(parsed.data.questionScores).length!==shortQuestions.length ||
          Object.keys(parsed.data.questionScores).some(id=>!shortIds.has(id))) {
        return ownerApiError('INVALID_REVIEW_ITEMS',400,'评阅题目与本次简答题不匹配',headers);
      }
      const shortResults:Record<string,{earned:number;total:number;answer:string}> = {};
      let shortEarned=0, shortTotal=0;
      for (const question of shortQuestions) {
        const total=question.points ?? 1;
        const earned=parsed.data.questionScores[question.id];
        if (!Number.isFinite(total) || total<0 || earned>total) {
          return ownerApiError('INVALID_SCORE',400,'评分超出题目分值，请重新检查',headers);
        }
        const answer=attempt.answers[question.id];
        shortResults[question.id]={earned,total,answer:typeof answer==='string'?answer:Array.isArray(answer)?answer.join('、'):''};
        shortEarned+=earned; shortTotal+=total;
      }
      const finalEarned=Number(attempt.objective_earned)+shortEarned;
      const finalTotal=Number(attempt.objective_total)+shortTotal;
      if (!Number.isFinite(finalEarned)||!Number.isFinite(finalTotal)||finalEarned>finalTotal) {
        return ownerApiError('INVALID_SCORE',400,'最终成绩计算异常',headers);
      }

      const client=await getPool().connect();
      try {
        await client.query('BEGIN');
        const locked=await client.query(
          `SELECT id FROM edu_student_quiz_attempts
            WHERE organization_id=$1 AND id=$2 AND review_status='pending' FOR UPDATE`,
          [school.organization_id,attemptId]);
        if (!locked.rows[0]) {
          await client.query('ROLLBACK');
          return ownerApiError('ATTEMPT_ALREADY_REVIEWED',409,'该答卷已被其他教师完成评阅',headers);
        }
        await client.query(
          `UPDATE edu_student_quiz_attempts
              SET review_status='reviewed',short_answer_results=$3::jsonb,
                  teacher_feedback=NULLIF($4,''),final_earned=$5,final_total=$6,
                  reviewed_by_membership_id=$7,reviewed_at=now()
            WHERE organization_id=$1 AND id=$2`,
          [school.organization_id,attemptId,JSON.stringify(shortResults),parsed.data.feedback,finalEarned,finalTotal,school.id]);
        await client.query(
          `UPDATE edu_student_learning_records
              SET review_status='reviewed',final_earned=$3,final_total=$4,updated_at=now()
            WHERE organization_id=$1 AND quiz_attempt_id=$2`,
          [school.organization_id,attemptId,finalEarned,finalTotal]);
        const learningRecord = await client.query(
          `SELECT id FROM edu_student_learning_records WHERE organization_id=$1 AND quiz_attempt_id=$2 LIMIT 1`,
          [school.organization_id,attemptId],
        );
        const learningRecordId=learningRecord.rows[0]?.id as string|undefined;
        if(learningRecordId){
          for(const question of shortQuestions){
            const result=shortResults[question.id];
            const mappings=await client.query(
              `SELECT i.id AS item_id,i.textbook_edition_id,k.knowledge_node_id,k.weight
                 FROM edu_assessment_items i
                 JOIN edu_course_versions v ON v.organization_id=i.organization_id AND v.id=i.course_version_id AND v.course_id=i.course_id
                 JOIN edu_assessment_item_knowledge k ON k.item_id=i.id
                WHERE i.organization_id=$1 AND i.course_id=$2 AND i.scene_id=$3 AND i.question_id=$4
                  AND i.status='teacher_verified' AND k.verification_status='verified'
                  AND v.outline->>'nativeStageId'=$5`,
              [school.organization_id,attempt.course_id,attempt.scene_id,question.id,attempt.stage_id],
            );
            for(const mapping of mappings.rows){
              const weight=Number(mapping.weight);
              await client.query(
                `INSERT INTO edu_learning_evidence
                  (organization_id,class_id,course_id,student_membership_id,learning_record_id,assessment_item_id,
                   textbook_edition_id,knowledge_node_id,evidence_type,earned_score,total_score,is_correct,
                   evidence_status,source_payload,occurred_at)
                 VALUES($1,$2,$3,$4,$5,$6,$7,$8,'quiz_response',$9,$10,NULL,'teacher_verified',$11::jsonb,now())
                 ON CONFLICT DO NOTHING`,
                [school.organization_id,attempt.class_id,attempt.course_id,
                 (await client.query(`SELECT student_membership_id FROM edu_student_quiz_attempts WHERE organization_id=$1 AND id=$2`,[school.organization_id,attemptId])).rows[0]?.student_membership_id,
                 learningRecordId,mapping.item_id,mapping.textbook_edition_id,mapping.knowledge_node_id,
                 result.earned*weight,result.total*weight,
                 JSON.stringify({sceneId:attempt.scene_id,questionId:question.id,weight,grading:'teacher_reviewed'})],
              );
            }
          }
        }

        await client.query('COMMIT');
        const response=withOwnerResponseHeaders(apiSuccess({reviewed:true,finalEarned,finalTotal,reviewStatus:'reviewed'}),headers);
        response.headers.set('Cache-Control','private, no-store');
        return response;
      } catch(error) { await client.query('ROLLBACK').catch(()=>undefined); throw error; }
      finally { client.release(); }
    } catch(error) {
      console.error('[edu] teacher quiz review failed',error);
      return ownerApiError('EDU_REVIEW_FAILED',503,'提交评阅失败，请稍后重试',headers);
    }
  });
}
