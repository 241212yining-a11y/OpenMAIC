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
    connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}
type Student = { id: string; organization_id: string };
async function resolveStudent(principal: OwnerPrincipal): Promise<Student | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Student>(
    `SELECT m.id,m.organization_id FROM edu_memberships m
       JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.role='student' AND m.status='active'
        AND m.identity_source IN ('school_sso','school_sis','school_managed')
        AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, headers) => {
    try {
      const student = await resolveStudent(principal);
      if (!student) return ownerApiError('TRUSTED_STUDENT_IDENTITY_REQUIRED',403,'当前登录身份未通过学校可信身份核验',headers);
      const pool = getPool();
      const sessions = await pool.query(
        `SELECT s.id AS "learningSessionId",s.course_id AS "courseId",s.stage_id AS "stageId",
                s.class_id AS "classId",cls.name AS "className",c.title AS "courseTitle",
                s.status,s.started_at AS "startedAt",s.last_activity_at AS "lastActivityAt",
                s.completed_at AS "completedAt",s.total_duration_seconds AS "totalDurationSeconds",
                (SELECT COUNT(*)::int FROM edu_student_scene_progress p
                  WHERE p.organization_id=s.organization_id AND p.learning_session_id=s.id) AS "visitedPageCount",
                (SELECT COUNT(*)::int FROM edu_student_scene_progress p
                  WHERE p.organization_id=s.organization_id AND p.learning_session_id=s.id AND p.completed_at IS NOT NULL) AS "completedPageCount",
                (SELECT COUNT(*)::int FROM edu_student_quiz_attempts q
                  WHERE q.organization_id=s.organization_id AND q.learning_session_id=s.id) AS "quizAttemptCount"
           FROM edu_student_course_learning_sessions s
           JOIN edu_courses c ON c.organization_id=s.organization_id AND c.id=s.course_id AND c.status='published'
           JOIN edu_classes cls ON cls.organization_id=s.organization_id AND cls.id=s.class_id AND cls.status='active'
           JOIN edu_class_members cm ON cm.organization_id=s.organization_id AND cm.class_id=s.class_id
                AND cm.membership_id=s.student_membership_id AND cm.member_type='student'
           JOIN edu_class_course_publications pub ON pub.organization_id=s.organization_id
                AND pub.class_id=s.class_id AND pub.course_id=s.course_id
          WHERE s.organization_id=$1 AND s.student_membership_id=$2
          ORDER BY s.started_at DESC LIMIT 300`,
        [student.organization_id,student.id]);
      const response=withOwnerResponseHeaders(apiSuccess({sessions:sessions.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] student learning history failed',error);
      return ownerApiError('EDU_STUDENT_HISTORY_UNAVAILABLE',503,'学习历史暂时无法读取，请确认数据库迁移 023 已执行',headers);
    }
  });
}
