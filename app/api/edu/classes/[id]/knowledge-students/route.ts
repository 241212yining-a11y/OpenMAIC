import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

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
  const result = await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(classId)) return ownerNotFound(new Headers());
  return withRequestOwner(request, async (principal, headers) => {
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const rows = await getPool().query(
        `SELECT m.id AS "studentMembershipId",m.display_name AS "studentName"
           FROM edu_class_members cm
           JOIN edu_classes c ON c.organization_id=cm.organization_id AND c.id=cm.class_id AND c.status='active'
           JOIN edu_memberships m ON m.organization_id=cm.organization_id AND m.id=cm.membership_id
          WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student'
            AND m.role='student' AND m.status='active'
            AND m.identity_source IN ('school_sso','school_sis','school_managed')
            AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL
            AND m.identity_verified_at IS NOT NULL
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members teacher
               WHERE teacher.organization_id=c.organization_id AND teacher.class_id=c.id
                 AND teacher.membership_id=$4 AND teacher.member_type='teacher'))
          ORDER BY m.display_name,m.id LIMIT 1000`,
        [school.organization_id,classId,school.role,school.id],
      );
      const response = withOwnerResponseHeaders(apiSuccess({ students: rows.rows }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] class knowledge students failed',error);
      return ownerApiError('EDU_KNOWLEDGE_STUDENTS_UNAVAILABLE',503,'无法读取班级可信学生名单，请检查学校身份和班级成员数据',headers);
    }
  });
}
