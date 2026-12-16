import 'server-only';

import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { getEduPool, sameOriginRequest } from '@/lib/server/edu/managed-accounts';
import { resolveEduStageStudentAccess } from '@/lib/server/edu/classroom-access';
import { gradeChoiceQuestions } from '@/lib/quiz/grading';
import type { QuizQuestion } from '@/lib/types/stage';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const answerValue = z.union([
  z.string().max(4000),
  z.array(z.string().max(500)).max(30),
]);
const requestSchema = z.object({
  sceneId: z.string().trim().min(1).max(160),
  attemptId: z.string().uuid(),
  learningSessionId: z.string().uuid(),
  answers: z.record(z.string().min(1).max(160), answerValue).refine(
    (value) => Object.keys(value).length <= 100,
    'too many answers',
  ),
});

type StudentMembership = {
  id: string;
  organization_id: string;
};

async function resolveStudent(principal: OwnerPrincipal): Promise<StudentMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getEduPool().query<StudentMembership>(
    `SELECT m.id, m.organization_id
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.role = 'student' AND m.status = 'active'
        AND m.identity_source IN ('school_sso', 'school_sis', 'school_managed')
        AND m.identity_issuer IS NOT NULL
        AND m.identity_subject IS NOT NULL
        AND m.identity_verified_at IS NOT NULL
      ORDER BY m.created_at ASC LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

type Params = { params: Promise<{ stageId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { stageId } = await params;
  if (!/^stage-[A-Za-z0-9_-]{4,80}$/.test(stageId)) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) {
    return ownerApiError('ORIGIN_CHECK_FAILED', 403, '请求来源校验失败', new Headers());
  }

  return withRequestOwner(request, async (principal, responseHeaders) => {
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) {
      return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    }
    const parsed = requestSchema.safeParse(body.value);
    if (!parsed.success) {
      return ownerApiError('INVALID_INPUT', 400, '答题内容格式无效', responseHeaders);
    }

    try {
      const [student, access] = await Promise.all([
        resolveStudent(principal),
        resolveEduStageStudentAccess(principal, stageId),
      ]);
      if (
        !student ||
        !access ||
        !access.isStudent ||
        !access.allowed ||
        !access.ownerId ||
        student.organization_id !== access.organizationId
      ) {
        return ownerNotFound(responseHeaders);
      }

      const store = await getOwnerScopedDocumentStore(access.ownerId);
      const document = await store.loadDocument(stageId);
      if (!document) return ownerNotFound(responseHeaders);

      const scene = document.scenes.find((item) => item.id === parsed.data.sceneId);
      if (!scene || scene.type !== 'quiz' || scene.content.type !== 'quiz') {
        return ownerApiError('QUIZ_NOT_FOUND', 404, '测验不存在或当前不可访问', responseHeaders);
      }

      const learningSession = await getEduPool().query(
        `SELECT id FROM edu_student_course_learning_sessions
          WHERE organization_id=$1 AND course_id=$2 AND student_membership_id=$3
            AND stage_id=$4 AND id=$5 AND status='in_progress'`,
        [access.organizationId,access.courseId,student.id,stageId,parsed.data.learningSessionId],
      );
      if (!learningSession.rows[0]) return ownerNotFound(responseHeaders);

      const questions = scene.content.questions as QuizQuestion[];
      const questionIds = new Set(questions.map((question) => question.id));
      if (Object.keys(parsed.data.answers).some((questionId) => !questionIds.has(questionId))) {
        return ownerApiError('INVALID_ANSWER', 400, '答题内容包含不属于本测验的题目', responseHeaders);
      }

      const objectiveQuestions = questions.filter((question) => question.type !== 'short_answer');
      const shortAnswerQuestions = questions.filter((question) => question.type === 'short_answer');
      const results = gradeChoiceQuestions(objectiveQuestions, parsed.data.answers);
      const objectiveEarned = results.reduce((sum, result) => sum + result.earned, 0);
      const objectiveTotal = objectiveQuestions.reduce((sum, question) => sum + (question.points ?? 1), 0);
      if (
        !Number.isFinite(objectiveEarned) ||
        !Number.isFinite(objectiveTotal) ||
        objectiveTotal < 0 ||
        objectiveEarned < 0 ||
        objectiveEarned > objectiveTotal
      ) {
        return ownerApiError('QUIZ_CONFIGURATION_INVALID', 409, '测验评分配置异常，请联系任课教师', responseHeaders);
      }

      const pool = getEduPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const assignment = await client.query<{ class_id: string }>(
          `SELECT assignment.class_id
             FROM edu_class_courses assignment
             JOIN edu_class_course_publications publication
               ON publication.organization_id = assignment.organization_id
              AND publication.class_id = assignment.class_id
              AND publication.course_id = assignment.course_id
             JOIN edu_class_members cm
               ON cm.organization_id = assignment.organization_id
              AND cm.class_id = assignment.class_id
              AND cm.membership_id = $3
              AND cm.member_type = 'student'
             JOIN edu_courses course
               ON course.organization_id = assignment.organization_id
              AND course.id = assignment.course_id
              AND course.status = 'published'
            WHERE assignment.organization_id = $1
              AND assignment.course_id = $2
            ORDER BY publication.published_at DESC
            LIMIT 1
            FOR SHARE OF assignment, publication, cm, course`,
          [access.organizationId, access.courseId, student.id],
        );
        const classId = assignment.rows[0]?.class_id;
        if (!classId) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }

        const inserted = await client.query(
          `INSERT INTO edu_student_quiz_attempts
             (organization_id, course_id, class_id, student_membership_id, learning_session_id,
              stage_id, scene_id, attempt_id, answers, objective_results,
              objective_earned, objective_total, needs_teacher_review)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13)
           ON CONFLICT (organization_id, student_membership_id, stage_id, scene_id, attempt_id)
           DO NOTHING
           RETURNING id`,
          [
            access.organizationId,
            access.courseId,
            classId,
            student.id,
            parsed.data.learningSessionId,
            stageId,
            scene.id,
            parsed.data.attemptId,
            JSON.stringify(parsed.data.answers),
            JSON.stringify(results),
            objectiveEarned,
            objectiveTotal,
            shortAnswerQuestions.length > 0,
          ],
        );

        if (inserted.rowCount === 1) {
          const attemptRecordId = inserted.rows[0]?.id as string | undefined;
          if (!attemptRecordId) throw new Error('Quiz attempt insert did not return its record');
          const reviewStatus = shortAnswerQuestions.length > 0 ? 'pending' : 'not_required';
          await client.query(
            `INSERT INTO edu_student_learning_records
               (organization_id,course_id,class_id,student_membership_id,quiz_attempt_id,
                objective_earned,objective_total,final_earned,final_total,review_status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (quiz_attempt_id) DO NOTHING`,
            [
              access.organizationId, access.courseId, classId, student.id, attemptRecordId,
              objectiveEarned, objectiveTotal,
              shortAnswerQuestions.length > 0 ? null : objectiveEarned,
              shortAnswerQuestions.length > 0 ? null : objectiveTotal,
              reviewStatus,
            ],
          );
          const learningRecord = await client.query(
            `SELECT id FROM edu_student_learning_records WHERE organization_id=$1 AND quiz_attempt_id=$2 LIMIT 1`,
            [access.organizationId,attemptRecordId],
          );
          const learningRecordId = learningRecord.rows[0]?.id as string | undefined;
          if (learningRecordId) {
            for (const result of results) {
              const question = objectiveQuestions.find((item) => item.id === result.questionId);
              if (!question) continue;
              const mappings = await client.query(
                `SELECT i.id AS item_id,i.textbook_edition_id,k.knowledge_node_id,k.weight
                   FROM edu_assessment_items i
                   JOIN edu_course_versions v ON v.organization_id=i.organization_id AND v.id=i.course_version_id AND v.course_id=i.course_id
                   JOIN edu_assessment_item_knowledge k ON k.item_id=i.id
                  WHERE i.organization_id=$1 AND i.course_id=$2 AND i.scene_id=$3 AND i.question_id=$4
                    AND i.status='teacher_verified' AND k.verification_status='verified'
                    AND v.outline->>'nativeStageId'=$5`,
                [access.organizationId,access.courseId,scene.id,result.questionId,stageId],
              );
              for (const mapping of mappings.rows) {
                const weight=Number(mapping.weight);
                const weightedTotal=(question.points ?? 1)*weight;
                if (weightedTotal <= 0) continue;
                await client.query(
                  `INSERT INTO edu_learning_evidence
                    (organization_id,class_id,course_id,student_membership_id,learning_record_id,assessment_item_id,
                     textbook_edition_id,knowledge_node_id,evidence_type,earned_score,total_score,is_correct,
                     evidence_status,source_payload,occurred_at)
                   VALUES($1,$2,$3,$4,$5,$6,$7,$8,'quiz_response',$9,$10,$11,'teacher_verified',$12::jsonb,now())
                   ON CONFLICT DO NOTHING`,
                  [access.organizationId,classId,access.courseId,student.id,learningRecordId,mapping.item_id,
                   mapping.textbook_edition_id,mapping.knowledge_node_id,result.earned*weight,weightedTotal,result.correct,
                   JSON.stringify({sceneId:scene.id,questionId:result.questionId,weight,grading:'server_objective'})],
                );
              }
            }
          }
        }

        if (inserted.rowCount === 0) {
          const existing = await client.query<{
            answers: Record<string, string | string[]>;
            objective_results: unknown;
            objective_earned: string;
            objective_total: string;
            needs_teacher_review: boolean;
          }>(
            `SELECT answers, objective_results, objective_earned, objective_total, needs_teacher_review
               FROM edu_student_quiz_attempts
              WHERE organization_id = $1 AND student_membership_id = $2
                AND stage_id = $3 AND scene_id = $4 AND attempt_id = $5`,
            [access.organizationId, student.id, stageId, scene.id, parsed.data.attemptId],
          );
          const prior = existing.rows[0];
          if (!prior || JSON.stringify(prior.answers) !== JSON.stringify(parsed.data.answers)) {
            await client.query('ROLLBACK');
            return ownerApiError('ATTEMPT_ID_CONFLICT', 409, '本次答题编号已使用，请重新开始测验', responseHeaders);
          }
          await client.query('COMMIT');
          const response = withOwnerResponseHeaders(apiSuccess({
            submitted: true,
            duplicate: true,
            objectiveResults: prior.objective_results,
            objectiveEarned: Number(prior.objective_earned),
            objectiveTotal: Number(prior.objective_total),
            needsTeacherReview: prior.needs_teacher_review,
          }), responseHeaders);
          response.headers.set('Cache-Control', 'private, no-store');
          return response;
        }

        await client.query('COMMIT');
        const response = withOwnerResponseHeaders(apiSuccess({
          submitted: true,
          duplicate: false,
          objectiveResults: results,
          objectiveEarned,
          objectiveTotal,
          needsTeacherReview: shortAnswerQuestions.length > 0,
        }), responseHeaders);
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] student quiz submission failed', error);
      return ownerApiError('EDU_QUIZ_SUBMISSION_FAILED', 503, '提交测验失败，请稍后重试', responseHeaders);
    }
  });
}
