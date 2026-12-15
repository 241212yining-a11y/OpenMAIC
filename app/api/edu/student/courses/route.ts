import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global {
  // eslint-disable-next-line no-var
  var __openmaicEduPool: Pool | undefined;
}

function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}

type Student = { id: string; organization_id: string };

async function resolveStudent(principal: OwnerPrincipal): Promise<Student | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Student>(
    `SELECT m.id, m.organization_id
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.role = 'student'
        AND m.status = 'active'
        AND m.identity_source IN ('school_sso', 'school_sis', 'school_managed')
        AND m.identity_issuer IS NOT NULL
        AND m.identity_subject IS NOT NULL
        AND m.identity_verified_at IS NOT NULL
      ORDER BY m.created_at ASC LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    try {
      const student = await resolveStudent(principal);
      if (!student) {
        return ownerApiError(
          'TRUSTED_STUDENT_IDENTITY_REQUIRED',
          403,
          '当前登录身份未通过学校可信身份核验，暂不能查看学生课程',
          responseHeaders,
        );
      }

      const result = await getPool().query(
        `SELECT c.id AS "courseId",
                c.native_stage_id AS "stageId",
                c.title,
                c.subject,
                c.grade_label AS "grade",
                c.duration_minutes AS "durationMinutes",
                cls.id AS "classId",
                cls.name AS "className",
                publication.published_at AS "publishedAt",
                latest.version_number AS "latestVersion"
           FROM edu_class_members student_class
           JOIN edu_classes cls
             ON cls.organization_id = student_class.organization_id
            AND cls.id = student_class.class_id
            AND cls.status = 'active'
           JOIN edu_class_courses assignment
             ON assignment.organization_id = student_class.organization_id
            AND assignment.class_id = student_class.class_id
           JOIN edu_class_course_publications publication
             ON publication.organization_id = assignment.organization_id
            AND publication.class_id = assignment.class_id
            AND publication.course_id = assignment.course_id
           JOIN edu_courses c
             ON c.organization_id = assignment.organization_id
            AND c.id = assignment.course_id
            AND c.status = 'published'
           LEFT JOIN LATERAL (
             SELECT version_number
               FROM edu_course_versions
              WHERE organization_id = c.organization_id
                AND course_id = c.id
              ORDER BY version_number DESC
              LIMIT 1
           ) latest ON true
          WHERE student_class.organization_id = $1
            AND student_class.membership_id = $2
            AND student_class.member_type = 'student'
          ORDER BY publication.published_at DESC
          LIMIT 200`,
        [student.organization_id, student.id],
      );

      const response = withOwnerResponseHeaders(
        apiSuccess({ courses: result.rows }),
        responseHeaders,
      );
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] student published course list failed', error);
      return ownerApiError(
        'EDU_STUDENT_COURSES_UNAVAILABLE',
        503,
        '暂时无法读取已发布课程，请联系学校管理员',
        responseHeaders,
      );
    }
  });
}
