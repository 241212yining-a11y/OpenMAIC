import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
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

type Membership = { id: string; organization_id: string; role: 'school_admin' | 'teacher' };

async function resolveTeacher(principal: OwnerPrincipal): Promise<Membership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Membership>(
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

type Params = { params: Promise<{ id: string }> };
const memberSchema = z.object({
  membershipId: z.string().uuid(),
  memberType: z.enum(['teacher', 'student']),
});

async function canManageClass(
  principal: OwnerPrincipal,
  school: Membership,
  classId: string,
): Promise<{ exists: boolean; canManage: boolean }> {
  const result = await getPool().query(
    `SELECT c.id,
            (c.created_by = $3 OR EXISTS (
              SELECT 1 FROM edu_class_members mine
               WHERE mine.organization_id = c.organization_id
                 AND mine.class_id = c.id
                 AND mine.membership_id = $2
                 AND mine.member_type = 'teacher'
            )) AS "isClassTeacher"
       FROM edu_classes c
      WHERE c.organization_id = $1 AND c.id = $4 AND c.status = 'active'`,
    [school.organization_id, school.id, principal.ownerId, classId],
  );
  return {
    exists: Boolean(result.rows[0]),
    canManage: school.role === 'school_admin' || Boolean(result.rows[0]?.isClassTeacher),
  };
}

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    try {
      const school = await resolveTeacher(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const access = await canManageClass(principal, school, id);
      if (!access.exists) return ownerNotFound(responseHeaders);
      if (!access.canManage) return ownerApiError('CLASS_ACCESS_FORBIDDEN', 403, '只有班级任课教师或学校管理员可以查看名册', responseHeaders);
      const result = await getPool().query(
        `SELECT m.id AS "membershipId", m.display_name AS "displayName",
                cm.member_type AS "memberType", cm.created_at AS "joinedAt"
           FROM edu_class_members cm
           JOIN edu_memberships m
             ON m.organization_id = cm.organization_id AND m.id = cm.membership_id
          WHERE cm.organization_id = $1 AND cm.class_id = $2
            AND m.status = 'active'
            AND (cm.member_type <> 'student' OR (
              m.identity_source IN ('school_sso', 'school_sis')
              AND m.identity_issuer IS NOT NULL
              AND m.identity_subject IS NOT NULL
              AND m.identity_verified_at IS NOT NULL
            ))
          ORDER BY cm.member_type, m.display_name NULLS LAST, cm.created_at`,
        [school.organization_id, id],
      );
      return withOwnerResponseHeaders(apiSuccess({ members: result.rows }), responseHeaders);
    } catch (error) {
      console.error('[edu] class roster read failed', error);
      return ownerApiError('EDU_CLASS_ROSTER_UNAVAILABLE', 503, '无法读取班级名册', responseHeaders);
    }
  });
}

export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    const parsed = memberSchema.safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT', 400, '班级成员信息无效', responseHeaders);

    try {
      const school = await resolveTeacher(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const access = await canManageClass(principal, school, id);
      if (!access.exists) return ownerNotFound(responseHeaders);
      if (!access.canManage) return ownerApiError('CLASS_ACCESS_FORBIDDEN', 403, '只有班级任课教师或学校管理员可以管理名册', responseHeaders);
      if (parsed.data.memberType === 'teacher' && school.role !== 'school_admin') {
        return ownerApiError('TEACHER_ASSIGNMENT_FORBIDDEN', 403, '新增班级教师仅限学校管理员操作', responseHeaders);
      }
      const inserted = await getPool().query(
        `INSERT INTO edu_class_members (organization_id, class_id, membership_id, member_type)
         SELECT m.organization_id, $2, m.id, $4
           FROM edu_memberships m
          WHERE m.organization_id = $1 AND m.id = $3
            AND m.status = 'active' AND m.role = $4
            AND (
              $4 <> 'student'
              OR (
                m.identity_source IN ('school_sso', 'school_sis', 'school_managed')
                AND m.identity_issuer IS NOT NULL
                AND m.identity_subject IS NOT NULL
                AND m.identity_verified_at IS NOT NULL
              )
            )
         ON CONFLICT (class_id, membership_id) DO NOTHING
         RETURNING membership_id AS "membershipId"`,
        [school.organization_id, id, parsed.data.membershipId, parsed.data.memberType],
      );
      if (inserted.rowCount === 0) {
        const existing = await getPool().query(
          `SELECT 1 FROM edu_class_members
            WHERE organization_id = $1 AND class_id = $2 AND membership_id = $3
            AND EXISTS (
              SELECT 1 FROM edu_memberships m
               WHERE m.organization_id = $1 AND m.id = $3
                 AND m.status = 'active' AND m.role = $4
                 AND (
                   $4 <> 'student'
                   OR (
                     m.identity_source IN ('school_sso', 'school_sis', 'school_managed')
                     AND m.identity_issuer IS NOT NULL
                     AND m.identity_subject IS NOT NULL
                     AND m.identity_verified_at IS NOT NULL
                   )
                 )
            )`,
          [school.organization_id, id, parsed.data.membershipId, parsed.data.memberType],
        );
        if (existing.rowCount === 0) {
          return ownerApiError('MEMBER_NOT_FOUND', 404, '找不到该学校中对应类型的有效成员，或学生身份尚未通过学校可信身份系统核验', responseHeaders);
        }
      }
      return withOwnerResponseHeaders(
        apiSuccess({ added: inserted.rowCount === 1, membershipId: parsed.data.membershipId }),
        responseHeaders,
      );
    } catch (error) {
      console.error('[edu] add class member failed', error);
      return ownerApiError('EDU_CLASS_MEMBER_ADD_FAILED', 503, '无法添加班级成员，请检查学校数据库配置', responseHeaders);
    }
  });
}

export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    const parsed = z.object({ membershipId: z.string().uuid() }).safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT', 400, '成员编号无效', responseHeaders);
    try {
      const school = await resolveTeacher(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const access = await canManageClass(principal, school, id);
      if (!access.exists) return ownerNotFound(responseHeaders);
      if (!access.canManage) return ownerApiError('CLASS_ACCESS_FORBIDDEN', 403, '只有班级任课教师或学校管理员可以管理名册', responseHeaders);
      const target = await getPool().query<{ member_type: string }>(
        `SELECT member_type FROM edu_class_members
          WHERE organization_id = $1 AND class_id = $2 AND membership_id = $3`,
        [school.organization_id, id, parsed.data.membershipId],
      );
      if (target.rows[0]?.member_type === 'teacher' && school.role !== 'school_admin') {
        return ownerApiError('TEACHER_ASSIGNMENT_FORBIDDEN', 403, '移除班级教师仅限学校管理员操作', responseHeaders);
      }
      const removed = await getPool().query(
        `DELETE FROM edu_class_members
          WHERE organization_id = $1 AND class_id = $2 AND membership_id = $3
          RETURNING membership_id`,
        [school.organization_id, id, parsed.data.membershipId],
      );
      return withOwnerResponseHeaders(apiSuccess({ removed: removed.rowCount === 1 }), responseHeaders);
    } catch (error) {
      console.error('[edu] remove class member failed', error);
      return ownerApiError('EDU_CLASS_MEMBER_REMOVE_FAILED', 503, '无法移除班级成员', responseHeaders);
    }
  });
}
