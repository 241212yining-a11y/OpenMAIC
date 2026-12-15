import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';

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
type Params = { params: Promise<{ id: string }> };
const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function GET(request: Request, { params }: Params) {
  const { id: classId } = await params;
  return withRequestOwner(request, async (principal, headers) => {
    if (!validId(classId)) return ownerNotFound(headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const result = await getPool().query(
        `SELECT a.id AS "attemptId",a.course_id AS "courseId",c.title AS "courseTitle",
                a.stage_id AS "stageId",a.scene_id AS "sceneId",a.answers,
                a.objective_results AS "objectiveResults",
                a.objective_earned AS "objectiveEarned",a.objective_total AS "objectiveTotal",
                a.needs_teacher_review AS "needsTeacherReview",a.review_status AS "reviewStatus",
                a.short_answer_results AS "shortAnswerResults",a.teacher_feedback AS "teacherFeedback",
                a.final_earned AS "finalEarned",a.final_total AS "finalTotal",
                a.submitted_at AS "submittedAt",m.display_name AS "studentName",
                a.student_membership_id AS "studentMembershipId",
                owner.upstream_user_id AS "ownerId"
           FROM edu_student_quiz_attempts a
           JOIN edu_courses c ON c.organization_id=a.organization_id AND c.id=a.course_id
           JOIN edu_memberships m ON m.organization_id=a.organization_id AND m.id=a.student_membership_id
           JOIN edu_courses course ON course.organization_id=a.organization_id AND course.id=a.course_id
           JOIN edu_memberships owner ON owner.organization_id=course.organization_id AND owner.id=course.owner_membership_id
           JOIN edu_classes cls ON cls.organization_id=a.organization_id AND cls.id=a.class_id
          WHERE a.organization_id=$1 AND a.class_id=$2
            AND cls.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm
               WHERE cm.organization_id=a.organization_id AND cm.class_id=a.class_id
                 AND cm.membership_id=$4 AND cm.member_type='teacher'
            ))
          ORDER BY CASE WHEN a.review_status='pending' THEN 0 ELSE 1 END,
                   a.submitted_at DESC
          LIMIT 300`,
        [school.organization_id,classId,school.role,school.id]);
      const documentCache = new Map<string, unknown>();
      const attempts: Array<Record<string, unknown>> = [];
      for (const raw of result.rows as Array<Record<string, unknown> & { ownerId: string; stageId: string; sceneId: string }>) {
        let document = documentCache.get(raw.stageId);
        if (document === undefined) {
          const loaded = await (await getOwnerScopedDocumentStore(raw.ownerId)).loadDocument(raw.stageId);
          document = loaded as typeof document;
          documentCache.set(raw.stageId, document);
        }
        const typedDocument = document as { scenes: Array<{ id: string; type: string; content: { type: string; questions: Array<{ id: string; question: string; type: string; points?: number }> } }> } | null | undefined;
        const scene = typedDocument?.scenes.find((item) => item.id === raw.sceneId && item.type === 'quiz' && item.content.type === 'quiz');
        const questions = scene ? scene.content.questions.map((question) => ({
          id: question.id, question: question.question, type: question.type, points: question.points ?? 1,
        })) : [];
        const { ownerId: _ownerId, ...publicRow } = raw;
        attempts.push({ ...publicRow, questions });
      }
      const response = withOwnerResponseHeaders(apiSuccess({ attempts }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] teacher quiz review list failed',error);
      return ownerApiError('EDU_REVIEW_LIST_UNAVAILABLE',503,'无法读取测验提交，请检查迁移 007、008',headers);
    }
  });
}
