import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global {
  // eslint-disable-next-line no-var
  var __openmaicEduPool: Pool | undefined;
}

function getPool() {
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

type TeacherMembership = {
  id: string;
  organization_id: string;
  role: 'teacher' | 'school_admin';
};

async function resolveTeacher(principal: OwnerPrincipal): Promise<TeacherMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<TeacherMembership>(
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

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  gradeLabel: z.string().trim().max(80).optional().default(''),
  academicYear: z.string().trim().max(32).optional().default(''),
});

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    try {
      const membership = await resolveTeacher(principal);
      if (!membership) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const result = await getPool().query(
        `SELECT c.id, c.name, c.grade_label AS "gradeLabel",
                c.academic_year AS "academicYear", c.status,
                c.created_at AS "createdAt", c.updated_at AS "updatedAt",
                COUNT(*) FILTER (WHERE cm.member_type = 'student')::int AS "studentCount",
                COUNT(*) FILTER (WHERE cm.member_type = 'teacher')::int AS "teacherCount",
                BOOL_OR(cm.membership_id = $2 AND cm.member_type = 'teacher') AS "isMyClass"
           FROM edu_classes c
           LEFT JOIN edu_class_members cm
             ON cm.organization_id = c.organization_id AND cm.class_id = c.id
          WHERE c.organization_id = $1
          GROUP BY c.id
          ORDER BY c.updated_at DESC
          LIMIT 200`,
        [membership.organization_id, membership.id],
      );
      return withOwnerResponseHeaders(apiSuccess({ classes: result.rows }), responseHeaders);
    } catch (error) {
      console.error('[edu] class list failed', error);
      return ownerApiError('EDU_CLASS_LIST_UNAVAILABLE', 503, '无法读取班级，请检查学校数据库迁移', responseHeaders);
    }
  });
}

export async function POST(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    const parsed = createSchema.safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT', 400, '请填写有效的班级名称、年级和学年', responseHeaders);

    try {
      const membership = await resolveTeacher(principal);
      if (!membership) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const created = await client.query(
          `INSERT INTO edu_classes
             (organization_id, name, grade_label, academic_year, created_by)
           VALUES ($1, $2, NULLIF($3, ''), $4, $5)
           RETURNING id, name, grade_label AS "gradeLabel",
                     academic_year AS "academicYear", status,
                     created_at AS "createdAt"`,
          [membership.organization_id, parsed.data.name, parsed.data.gradeLabel, parsed.data.academicYear, principal.ownerId],
        );
        await client.query(
          `INSERT INTO edu_class_members (organization_id, class_id, membership_id, member_type)
           VALUES ($1, $2, $3, 'teacher')
           ON CONFLICT (class_id, membership_id) DO NOTHING`,
          [membership.organization_id, created.rows[0].id, membership.id],
        );
        await client.query('COMMIT');
        return withOwnerResponseHeaders(apiSuccess({ class: created.rows[0] }), responseHeaders);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        if ((error as { code?: string }).code === '23505') {
          return ownerApiError('CLASS_ALREADY_EXISTS', 409, '该学年下已存在同名班级', responseHeaders);
        }
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] class creation failed', error);
      return ownerApiError('EDU_CLASS_CREATE_FAILED', 503, '无法创建班级，请检查学校数据库配置', responseHeaders);
    }
  });
}
