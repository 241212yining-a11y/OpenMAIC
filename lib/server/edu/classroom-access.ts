import 'server-only';

import { Pool } from 'pg';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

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

export type EduStageStudentAccess = {
  courseId: string;
  courseTitle: string;
  organizationId: string;
  ownerId: string | null;
  allowed: boolean;
  isStudent: boolean;
};

/**
 * Resolve a student's access to an Edu-linked native stage.
 *
 * A stage id is only a lookup key, never a credential. Access is granted only
 * when the verified server principal maps to one active, trusted student
 * membership that is an active member of a class with an explicit publication
 * row for this course. The course's native owner is resolved server-side and
 * the native stage_meta owner/private state is checked as a second boundary.
 *
 * null means the stage is not linked to an Edu course. Callers handling legacy
 * OpenMAIC media may preserve their legacy policy in that case; Edu-linked
 * stages must fail closed when allowed is false.
 */
export async function resolveEduStageStudentAccess(
  principal: OwnerPrincipal,
  stageId: string,
): Promise<EduStageStudentAccess | null> {
  const sql = [
    'SELECT c.id AS "courseId",',
    '       c.title AS "courseTitle",',
    '       c.organization_id AS "organizationId",',
    '       owner.upstream_user_id AS "ownerId",',
    "       COALESCE(principal_membership.role = 'student', false) AS \"isStudent\",
    '       (',
    "         o.status = 'active'",
    '         AND owner.id IS NOT NULL',
    "         AND owner.status = 'active'",
    '         AND stage_meta.owner_id = owner.upstream_user_id',
    '         AND stage_meta.is_public = false',
    '         AND (',
    '           (',
    '             principal_membership.id IS NOT NULL',
    "             AND principal_membership.status = 'active'",
    "             AND principal_membership.role IN ('teacher', 'school_admin')",
    '             AND owner.upstream_user_id = $2',
    '           )',
    '           OR',
    '           (',
    '             principal_membership.id IS NOT NULL',
    "             AND principal_membership.role = 'student'",
    "             AND principal_membership.status = 'active'",
    "             AND principal_membership.identity_source IN ('school_sso', 'school_sis', 'school_managed')",
    '             AND principal_membership.identity_issuer IS NOT NULL',
    '             AND principal_membership.identity_subject IS NOT NULL',
    '             AND principal_membership.identity_verified_at IS NOT NULL',
    "             AND c.status = 'published'",
    '             AND EXISTS (',
    '               SELECT 1',
    '                 FROM edu_class_courses assignment',
    '                 JOIN edu_class_course_publications publication',
    '                   ON publication.organization_id = assignment.organization_id',
    '                  AND publication.class_id = assignment.class_id',
    '                  AND publication.course_id = assignment.course_id',
    '                 JOIN edu_classes cls',
    '                   ON cls.organization_id = assignment.organization_id',
    '                  AND cls.id = assignment.class_id',
    '                 JOIN edu_class_members class_member',
    '                   ON class_member.organization_id = assignment.organization_id',
    '                  AND class_member.class_id = assignment.class_id',
    '                  AND class_member.membership_id = principal_membership.id',
    "                  AND class_member.member_type = 'student'",
    '                WHERE assignment.organization_id = c.organization_id',
    '                  AND assignment.course_id = c.id',
    "                  AND cls.status = 'active'",
    '             )',
    '           )',
    '         )',
    '       ) AS allowed',
    '  FROM edu_courses c',
    '  JOIN edu_organizations o ON o.id = c.organization_id',
    '  LEFT JOIN edu_memberships owner',
    '    ON owner.organization_id = c.organization_id',
    '   AND owner.id = c.owner_membership_id',
    '  LEFT JOIN stage_meta',
    '    ON stage_meta.stage_id = c.native_stage_id',
    '  LEFT JOIN edu_memberships principal_membership',
    '    ON principal_membership.organization_id = c.organization_id',
    '   AND principal_membership.upstream_user_id = $2',
    '   AND $3::boolean',
    ' WHERE c.native_stage_id = $1',
    ' ORDER BY c.created_at',
    ' LIMIT 2',
  ].join('\n');

  const result = await getPool().query<EduStageStudentAccess>(sql, [
    stageId,
    principal.ownerId,
    principal.kind === 'user' && principal.assurance === 'verified',
  ]);

  // A native stage must map to exactly one Edu course across all tenants.
  if (result.rows.length === 0) return null;
  if (result.rows.length !== 1) {
    return {
      courseId: result.rows[0].courseId,
      courseTitle: result.rows[0].courseTitle,
      organizationId: result.rows[0].organizationId,
      ownerId: null,
      allowed: false,
      isStudent: false,
    };
  }
  return result.rows[0];
}
