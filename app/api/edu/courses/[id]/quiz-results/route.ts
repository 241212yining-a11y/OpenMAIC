import 'server-only';

import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { getEduPool } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type StaffMembership = {
  id: string;
  organization_id: string;
  role: 'teacher' | 'school_admin';
};

async function resolveStaff(principal: OwnerPrincipal): Promise<StaffMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getEduPool().query<StaffMembership>(
    `SELECT m.id, m.organization_id, m.role
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.status = 'active'
        AND m.role IN ('teacher', 'school_admin')
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

type CourseAccess = {
  stageId: string;
  ownerId: string;
  canViewAll: boolean;
};

type StoredAttempt = {
  id: string;
  classId: string;
  className: string;
  studentName: string | null;
  sceneId: string;
  answers: Record<string, string | string[]>;
  objectiveResults: Array<{
    questionId: string;
    status: 'correct' | 'incorrect';
    earned: number;
    correct?: boolean;
  }>;
  objectiveEarned: string | number;
  objectiveTotal: string | number;
  needsTeacherReview: boolean;
  submittedAt: string;
};

type QuizQuestionSummary = {
  id: string;
  question: string;
  type: string;
  options: Array<{ label: string; value: string }>;
};

type Params = { params: Promise<{ id: string }> };

/**
 * Teacher-only read model for a course's student submissions.
 *
 * Access is limited to the course-owning teacher, a teacher assigned to one
 * of the course's classes, or a school administrator in the same tenant.
 * The request never supplies a student, organization, class, or owner id as
 * authority. Answers are returned to authorized school staff only; answer
 * keys and scoring configuration are intentionally omitted from this view.
 */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);

    try {
      const staff = await resolveStaff(principal);
      if (!staff) {
        return ownerApiError(
          'TEACHER_ACCESS_REQUIRED',
          403,
          '当前账号尚未绑定唯一且有效的学校教师身份',
          responseHeaders,
        );
      }

      const courseResult = await getEduPool().query<CourseAccess>(
        `SELECT c.native_stage_id AS "stageId",
                owner.upstream_user_id AS "ownerId",
                ($4::text = 'school_admin' OR c.owner_membership_id = $3) AS "canViewAll"
           FROM edu_courses c
           JOIN edu_organizations o
             ON o.id = c.organization_id AND o.status = 'active'
           JOIN edu_memberships owner
             ON owner.organization_id = c.organization_id
            AND owner.id = c.owner_membership_id
           JOIN stage_meta native_stage
             ON native_stage.stage_id = c.native_stage_id
            AND native_stage.owner_id = owner.upstream_user_id
            AND native_stage.is_public = false
          WHERE c.organization_id = $1
            AND c.id = $2
            AND (
              $4::text = 'school_admin'
              OR c.owner_membership_id = $3
              OR EXISTS (
                SELECT 1
                  FROM edu_class_courses assignment
                  JOIN edu_class_members class_teacher
                    ON class_teacher.organization_id = assignment.organization_id
                   AND class_teacher.class_id = assignment.class_id
                   AND class_teacher.membership_id = $3
                   AND class_teacher.member_type = 'teacher'
                 WHERE assignment.organization_id = c.organization_id
                   AND assignment.course_id = c.id
              )
            )
          LIMIT 1`,
        [staff.organization_id, id, staff.id, staff.role],
      );
      const course = courseResult.rows[0];
      if (!course) return ownerNotFound(responseHeaders);

      const url = new URL(request.url);
      const requestedClassId = url.searchParams.get('classId');
      if (requestedClassId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedClassId)) {
        return ownerApiError('INVALID_CLASS_FILTER', 400, '班级筛选参数无效', responseHeaders);
      }
      const classId = requestedClassId || null;
      const requestedSceneId = url.searchParams.get('sceneId');
      if (requestedSceneId && requestedSceneId.length > 160) {
        return ownerApiError('INVALID_SCENE_FILTER', 400, '测验筛选参数无效', responseHeaders);
      }
      const sceneId = requestedSceneId || null;

      const attemptsResult = await getEduPool().query<StoredAttempt>(
        `SELECT attempt.id,
                attempt.class_id AS "classId",
                cls.name AS "className",
                student.display_name AS "studentName",
                attempt.scene_id AS "sceneId",
                attempt.answers,
                attempt.objective_results AS "objectiveResults",
                attempt.objective_earned AS "objectiveEarned",
                attempt.objective_total AS "objectiveTotal",
                attempt.needs_teacher_review AS "needsTeacherReview",
                attempt.submitted_at AS "submittedAt"
           FROM edu_student_quiz_attempts attempt
           JOIN edu_classes cls
             ON cls.organization_id = attempt.organization_id
            AND cls.id = attempt.class_id
           LEFT JOIN edu_memberships student
             ON student.organization_id = attempt.organization_id
            AND student.id = attempt.student_membership_id
          WHERE attempt.organization_id = $1
            AND attempt.course_id = $2
            AND ($3::uuid IS NULL OR attempt.class_id = $3)
            AND ($4::text IS NULL OR attempt.scene_id = $4)
            AND (
              $5::boolean
              OR EXISTS (
                SELECT 1
                  FROM edu_class_members permitted_teacher
                 WHERE permitted_teacher.organization_id = attempt.organization_id
                   AND permitted_teacher.class_id = attempt.class_id
                   AND permitted_teacher.membership_id = $6
                   AND permitted_teacher.member_type = 'teacher'
              )
            )
          ORDER BY attempt.submitted_at DESC
          LIMIT 501`,
        [staff.organization_id, id, classId, sceneId, course.canViewAll, staff.id],
      );

      const sceneDetails: Record<string, { title: string; questions: QuizQuestionSummary[] }> = {};
      if (course.stageId) {
        const document = await (await getOwnerScopedDocumentStore(course.ownerId)).loadDocument(course.stageId);
        if (document) {
          for (const scene of document.scenes) {
            if (scene.type !== 'quiz' || scene.content.type !== 'quiz') continue;
            sceneDetails[scene.id] = {
              title: scene.title,
              questions: scene.content.questions.map((question) => ({
                id: question.id,
                question: question.question,
                type: question.type,
                options: (question.options ?? []).map((option) => ({
                  label: option.label,
                  value: option.value,
                })),
              })),
            };
          }
        }
      }

      const truncated = attemptsResult.rows.length > 500;
      const attempts = attemptsResult.rows.slice(0, 500).map((attempt) => ({
        ...attempt,
        objectiveEarned: Number(attempt.objectiveEarned),
        objectiveTotal: Number(attempt.objectiveTotal),
        sceneTitle: sceneDetails[attempt.sceneId]?.title ?? '课堂测验',
        questions: sceneDetails[attempt.sceneId]?.questions ?? [],
      }));

      const response = withOwnerResponseHeaders(
        apiSuccess({
          courseId: id,
          attempts,
          total: attempts.length,
          truncated,
        }),
        responseHeaders,
      );
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] course quiz results read failed', error);
      return ownerApiError(
        'EDU_QUIZ_RESULTS_UNAVAILABLE',
        503,
        '暂时无法读取课程答题记录，请联系学校管理员',
        responseHeaders,
      );
    }
  });
}
