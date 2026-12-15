import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import {
  ownerApiError,
  ownerNotFound,
  withOwnerResponseHeaders,
} from '@/lib/server/agent-runtime/route-response';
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

type SchoolMembership = {
  id: string;
  organization_id: string;
  role: 'teacher' | 'school_admin';
};

async function resolveSchool(principal: OwnerPrincipal): Promise<SchoolMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<SchoolMembership>(
    `SELECT m.id, m.organization_id, m.role
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1 AND m.status = 'active'
        AND m.role IN ('teacher', 'school_admin')
      ORDER BY m.created_at ASC LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

type Params = { params: Promise<{ id: string; courseId: string }> };

async function changePublication(
  request: Request,
  params: Params,
  publish: boolean,
) {
  const { id: classId, courseId } = await params.params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(classId) || !/^[0-9a-f-]{36}$/i.test(courseId)) {
      return ownerNotFound(responseHeaders);
    }

    try {
      const school = await resolveSchool(principal);
      if (!school) {
        return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号没有有效的学校教师或管理员身份', responseHeaders);
      }

      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const classResult = await client.query(
          `SELECT c.id,
                  (c.created_by = $3 OR EXISTS (
                    SELECT 1 FROM edu_class_members cm
                     WHERE cm.organization_id = c.organization_id
                       AND cm.class_id = c.id
                       AND cm.membership_id = $2
                       AND cm.member_type = 'teacher'
                  )) AS "isClassTeacher"
             FROM edu_classes c
            WHERE c.organization_id = $1 AND c.id = $4 AND c.status = 'active'
            FOR UPDATE`,
          [school.organization_id, school.id, principal.ownerId, classId],
        );
        const cls = classResult.rows[0];
        if (!cls) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }
        if (school.role !== 'school_admin' && !cls.isClassTeacher) {
          await client.query('ROLLBACK');
          return ownerApiError('CLASS_ACCESS_FORBIDDEN', 403, '只有班级任课教师或学校管理员可以发布课程', responseHeaders);
        }

        const courseResult = await client.query(
          `SELECT c.id, c.owner_membership_id, c.status, c.native_stage_id,
                  owner.upstream_user_id AS owner_upstream_user_id,
                  stage_meta.owner_id AS native_owner_id,
                  stage_meta.is_public AS native_is_public
             FROM edu_courses c
             JOIN edu_memberships owner
               ON owner.organization_id = c.organization_id
              AND owner.id = c.owner_membership_id
             LEFT JOIN stage_meta ON stage_meta.stage_id = c.native_stage_id
            WHERE c.organization_id = $1 AND c.id = $2
            FOR UPDATE OF c`,
          [school.organization_id, courseId],
        );
        const course = courseResult.rows[0];
        if (!course) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }
        if (school.role !== 'school_admin' && course.owner_membership_id !== school.id) {
          await client.query('ROLLBACK');
          return ownerApiError('COURSE_PUBLICATION_FORBIDDEN', 403, '教师只能发布自己创建的课程', responseHeaders);
        }

        const assignment = await client.query(
          `SELECT 1 FROM edu_class_courses
            WHERE organization_id = $1 AND class_id = $2 AND course_id = $3`,
          [school.organization_id, classId, courseId],
        );
        if (assignment.rowCount !== 1) {
          await client.query('ROLLBACK');
          return ownerApiError('COURSE_NOT_ASSIGNED', 409, '请先将课程分配到该班级，再执行发布', responseHeaders);
        }

        if (publish) {
          if (
            !course.native_stage_id ||
            course.native_owner_id !== course.owner_upstream_user_id ||
            course.native_is_public !== false
          ) {
            await client.query('ROLLBACK');
            return ownerApiError(
              'NATIVE_CLASSROOM_NOT_PRIVATE',
              409,
              '原生课堂缺失或不属于课程创建者，或课堂未处于私有状态，不能发布给学生',
              responseHeaders,
            );
          }
          if (course.status !== 'published') {
            await client.query('ROLLBACK');
            return ownerApiError('COURSE_NOT_APPROVED', 409, '课程尚未通过学校管理员审核，不能发布给学生', responseHeaders);
          }
          await client.query(
            `INSERT INTO edu_class_course_publications
               (organization_id, class_id, course_id, published_by_membership_id)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (class_id, course_id)
             DO UPDATE SET published_by_membership_id = EXCLUDED.published_by_membership_id,
                           published_at = now()`,
            [school.organization_id, classId, courseId, school.id],
          );
        } else {
          await client.query(
            `DELETE FROM edu_class_course_publications
              WHERE organization_id = $1 AND class_id = $2 AND course_id = $3`,
            [school.organization_id, classId, courseId],
          );
        }

        await client.query('COMMIT');
        return withOwnerResponseHeaders(
          apiSuccess({ courseId, classId, published: publish }),
          responseHeaders,
        );
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] class course publication change failed', error);
      return ownerApiError(
        'EDU_CLASS_PUBLICATION_FAILED',
        503,
        '班级课程发布状态更新失败，请检查学校数据库配置',
        responseHeaders,
      );
    }
  });
}

export async function POST(request: Request, params: Params) {
  return changePublication(request, params, true);
}

export async function DELETE(request: Request, params: Params) {
  return changePublication(request, params, false);
}
