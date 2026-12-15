import 'server-only';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { getEduPool, sameOriginRequest } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  classId: z.string().uuid(),
  courseId: z.string().uuid(),
  studentMembershipId: z.string().uuid(),
  subjectId: z.number().int().positive().optional(),
  gradeGroup: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  gradeId: z.number().int().positive().optional(),
  knowledgeVersionId: z.string().trim().max(80).optional(),
  enableStepGrading: z.boolean().default(true),
  enableAnalysis: z.boolean().default(true),
});

type TeacherMembership = { id: string; organization_id: string; role: 'teacher' };

async function resolveTeacher(principal: OwnerPrincipal): Promise<TeacherMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getEduPool().query<TeacherMembership>(
    `SELECT m.id, m.organization_id, m.role
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.status = 'active'
        AND m.role = 'teacher'
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return ownerApiError('ORIGIN_CHECK_FAILED', 403, '请求来源校验失败', new Headers());
  }

  return withRequestOwner(request, async (principal, headers) => {
    const teacher = await resolveTeacher(principal);
    if (!teacher) {
      return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '需要唯一且有效的学校教师身份', headers);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return ownerApiError('INVALID_JSON', 400, '请求内容不是有效 JSON', headers);
    }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return ownerApiError('INVALID_INPUT', 400, '试卷批改任务参数无效', headers);
    }

    const input = parsed.data;
    const sessionId = 'edu_' + randomUUID().replaceAll('-', '');
    try {
      const result = await getEduPool().query<{
        id: string;
        session_id: string;
        created_at: Date;
      }>(
        `INSERT INTO edu_paper_analysis_jobs
           (organization_id, class_id, course_id, student_membership_id,
            created_by_membership_id, session_id, subject_id, grade_group,
            grade_id, knowledge_version_id, enable_step_grading, enable_analysis)
         SELECT cls.organization_id, cls.id, course.id, student.id,
                teacher.id, $5, $6, $7, $8, $9, $10, $11
           FROM edu_classes cls
           JOIN edu_class_members teacher_member
             ON teacher_member.organization_id = cls.organization_id
            AND teacher_member.class_id = cls.id
            AND teacher_member.membership_id = $4
            AND teacher_member.member_type = 'teacher'
           JOIN edu_memberships teacher
             ON teacher.organization_id = cls.organization_id
            AND teacher.id = teacher_member.membership_id
            AND teacher.status = 'active'
           JOIN edu_class_members student_member
             ON student_member.organization_id = cls.organization_id
            AND student_member.class_id = cls.id
            AND student_member.membership_id = $3
            AND student_member.member_type = 'student'
           JOIN edu_memberships student
             ON student.organization_id = cls.organization_id
            AND student.id = student_member.membership_id
            AND student.role = 'student'
            AND student.status = 'active'
            AND student.identity_source IN ('school_sso', 'school_sis')
            AND student.identity_issuer IS NOT NULL
            AND student.identity_subject IS NOT NULL
            AND student.identity_verified_at IS NOT NULL
           JOIN edu_class_courses assignment
             ON assignment.organization_id = cls.organization_id
            AND assignment.class_id = cls.id
            AND assignment.course_id = $2
           JOIN edu_class_course_publications publication
             ON publication.organization_id = cls.organization_id
            AND publication.class_id = cls.id
            AND publication.course_id = assignment.course_id
           JOIN edu_courses course
             ON course.organization_id = cls.organization_id
            AND course.id = assignment.course_id
            AND course.status = 'published'
          WHERE cls.organization_id = $1
            AND cls.id = $12::uuid
            AND cls.status = 'active'
          RETURNING id, session_id, created_at`,
        [
          teacher.organization_id,
          input.courseId,
          input.studentMembershipId,
          teacher.id,
          sessionId,
          input.subjectId ?? null,
          input.gradeGroup ?? null,
          input.gradeId ?? null,
          input.knowledgeVersionId ?? null,
          input.enableStepGrading,
          input.enableAnalysis,
          input.classId,
        ],
      );

      // Only a teacher assigned to the selected class can initiate a
      // student-specific paper analysis job.
      if (result.rowCount !== 1) {
        return ownerApiError('CLASS_STUDENT_COURSE_SCOPE_MISMATCH', 404, '班级、学生或已发布课程不存在，或当前教师无权操作', headers);
      }
      const response = withOwnerResponseHeaders(apiSuccess({
        jobId: result.rows[0].id,
        sessionId: result.rows[0].session_id,
        status: 'created',
        createdAt: result.rows[0].created_at,
        nextStep: 'upload_images',
      }), headers);
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] paper analysis job creation failed', error);
      return ownerApiError('PAPER_ANALYSIS_JOB_CREATE_FAILED', 503, '创建试卷批改任务失败，请检查迁移 009', headers);
    }
  });
}


export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, headers) => {
    const teacher = await resolveTeacher(principal);
    if (!teacher) {
      return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '需要唯一且有效的学校教师身份', headers);
    }
    const classId = new URL(request.url).searchParams.get('classId');
    if (classId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(classId)) {
      return ownerApiError('INVALID_CLASS_ID', 400, '班级 ID 无效', headers);
    }
    try {
      const result = await getEduPool().query(
        `SELECT j.id AS "jobId", j.class_id AS "classId", cls.name AS "className",
                j.course_id AS "courseId", course.title AS "courseTitle",
                j.student_membership_id AS "studentMembershipId",
                student.display_name AS "studentName", j.session_id AS "sessionId",
                j.paper_id AS "paperId", j.status, j.enable_step_grading AS "enableStepGrading",
                j.enable_analysis AS "enableAnalysis", j.failure_code AS "failureCode",
                j.failure_message AS "failureMessage", j.created_at AS "createdAt",
                j.updated_at AS "updatedAt", j.completed_at AS "completedAt"
           FROM edu_paper_analysis_jobs j
           JOIN edu_classes cls
             ON cls.organization_id = j.organization_id AND cls.id = j.class_id
           JOIN edu_courses course
             ON course.organization_id = j.organization_id AND course.id = j.course_id
           JOIN edu_memberships student
             ON student.organization_id = j.organization_id AND student.id = j.student_membership_id
          WHERE j.organization_id = $1
            AND ($2::uuid IS NULL OR j.class_id = $2::uuid)
            AND EXISTS (
              SELECT 1 FROM edu_class_members cm
               WHERE cm.organization_id = j.organization_id
                 AND cm.class_id = j.class_id
                 AND cm.membership_id = $3
                 AND cm.member_type = 'teacher'
            )
          ORDER BY j.created_at DESC
          LIMIT 100`,
        [teacher.organization_id, classId, teacher.id],
      );
      const response = withOwnerResponseHeaders(apiSuccess({ jobs: result.rows }), headers);
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] paper analysis job list failed', error);
      return ownerApiError('PAPER_ANALYSIS_JOB_LIST_FAILED', 503, '无法读取试卷批改任务，请检查迁移 009', headers);
    }
  });
}
