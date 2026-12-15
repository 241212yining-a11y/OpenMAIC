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

type StudentIdentity = {
  id: string;
  organization_id: string;
  organization_name: string;
  display_name: string | null;
};

async function resolveStudent(principal: OwnerPrincipal): Promise<StudentIdentity | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<StudentIdentity>(
    `SELECT m.id, m.organization_id, o.name AS organization_name,
            m.display_name
       FROM edu_memberships AS m
       JOIN edu_organizations AS o
         ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.role = 'student'
        AND m.status = 'active'
        AND m.identity_source IN ('school_sso', 'school_sis', 'school_managed')
        AND m.identity_issuer IS NOT NULL
        AND m.identity_subject IS NOT NULL
        AND m.identity_verified_at IS NOT NULL
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

/**
 * Student identity is derived exclusively from the verified host identity
 * principal. No studentId, membershipId, classId or organizationId is accepted
 * from the browser as an identity or authorization claim.
 */
export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    try {
      const student = await resolveStudent(principal);
      if (!student) {
        return ownerApiError(
          'TRUSTED_STUDENT_IDENTITY_REQUIRED',
          403,
          '当前登录身份未通过学校可信身份系统核验，暂不能访问学生空间',
          responseHeaders,
        );
      }
      const classes = await getPool().query(
        `SELECT c.id, c.name, c.grade_label AS "gradeLabel",
                c.academic_year AS "academicYear"
           FROM edu_class_members AS cm
           JOIN edu_classes AS c
             ON c.organization_id = cm.organization_id AND c.id = cm.class_id
          WHERE cm.organization_id = $1
            AND cm.membership_id = $2
            AND cm.member_type = 'student'
            AND c.status = 'active'
          ORDER BY c.name`,
        [student.organization_id, student.id],
      );
      return withOwnerResponseHeaders(
        apiSuccess({
          student: { displayName: student.display_name, schoolName: student.organization_name },
          classes: classes.rows,
        }),
        responseHeaders,
      );
    } catch (error) {
      console.error('[edu] trusted student identity resolution failed', error);
      return ownerApiError(
        'EDU_STUDENT_IDENTITY_UNAVAILABLE',
        503,
        '学生身份服务暂不可用，请联系学校管理员',
        responseHeaders,
      );
    }
  });
}
