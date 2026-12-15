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
  const r = await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return r.rows.length === 1 ? r.rows[0] : null;
}
type Params = { params: Promise<{ id: string }> };
const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function GET(request: Request, { params }: Params) {
  const { id: classId } = await params;
  return withRequestOwner(request, async (principal, headers) => {
    if (!validId(classId)) return ownerNotFound(headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const pool = getPool();
      const classAccess = await pool.query(
        `SELECT c.id,c.name,c.grade_label AS "gradeLabel",c.academic_year AS "academicYear"
           FROM edu_classes c
          WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm
               WHERE cm.organization_id=c.organization_id AND cm.class_id=c.id
                 AND cm.membership_id=$4 AND cm.member_type='teacher'
            )) LIMIT 1`,
        [school.organization_id,classId,school.role,school.id]);
      if (!classAccess.rows[0]) return ownerNotFound(headers);

      const [summary,students,courses,trend] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::int AS "attemptCount",
                  COUNT(*) FILTER (WHERE lr.review_status='pending')::int AS "pendingReviewCount",
                  COUNT(*) FILTER (WHERE lr.final_total IS NOT NULL AND lr.final_total>0)::int AS "gradedCount",
                  ROUND(AVG(lr.final_earned / NULLIF(lr.final_total,0)) * 100,1) AS "averagePercent",
                  (SELECT COUNT(*)::int FROM edu_class_members cm
                    WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student') AS "activeStudentCount"
             FROM edu_student_learning_records lr
            WHERE lr.organization_id=$1 AND lr.class_id=$2`,
          [school.organization_id,classId]),
        pool.query(
          `SELECT m.display_name AS "studentName",
                  COUNT(lr.id)::int AS "attemptCount",
                  COUNT(lr.id) FILTER (WHERE lr.review_status='pending')::int AS "pendingReviewCount",
                  ROUND(AVG(lr.final_earned / NULLIF(lr.final_total,0)) * 100,1) AS "averagePercent",
                  MAX(lr.completed_at) AS "lastActivityAt"
             FROM edu_class_members cm
             JOIN edu_memberships m ON m.organization_id=cm.organization_id AND m.id=cm.membership_id
             LEFT JOIN edu_student_learning_records lr
               ON lr.organization_id=cm.organization_id AND lr.class_id=cm.class_id
              AND lr.student_membership_id=cm.membership_id
            WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student'
            GROUP BY cm.membership_id,m.display_name
            ORDER BY "averagePercent" ASC NULLS LAST,m.display_name ASC
            LIMIT 500`,
          [school.organization_id,classId]),
        pool.query(
          `SELECT c.title AS "courseTitle",COUNT(lr.id)::int AS "attemptCount",
                  COUNT(lr.id) FILTER (WHERE lr.final_total IS NOT NULL)::int AS "gradedCount",
                  ROUND(AVG(lr.final_earned / NULLIF(lr.final_total,0)) * 100,1) AS "averagePercent"
             FROM edu_student_learning_records lr
             JOIN edu_courses c ON c.organization_id=lr.organization_id AND c.id=lr.course_id
            WHERE lr.organization_id=$1 AND lr.class_id=$2
            GROUP BY c.id,c.title
            ORDER BY MAX(lr.completed_at) DESC
            LIMIT 100`,
          [school.organization_id,classId]),
        pool.query(
          `SELECT to_char(date_trunc('day',lr.completed_at),'YYYY-MM-DD') AS day,
                  COUNT(*)::int AS "attemptCount",
                  ROUND(AVG(lr.final_earned / NULLIF(lr.final_total,0)) * 100,1) AS "averagePercent"
             FROM edu_student_learning_records lr
            WHERE lr.organization_id=$1 AND lr.class_id=$2
              AND lr.completed_at >= now() - interval '30 days'
            GROUP BY date_trunc('day',lr.completed_at)
            ORDER BY date_trunc('day',lr.completed_at) ASC`,
          [school.organization_id,classId]),
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({
        class:classAccess.rows[0],
        summary:summary.rows[0],
        students:students.rows,
        courses:courses.rows,
        trend:trend.rows,
      }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch(error) {
      console.error('[edu] class learning analytics failed',error);
      return ownerApiError('EDU_ANALYTICS_UNAVAILABLE',503,'无法读取学习分析，请检查数据库迁移 008',headers);
    }
  });
}
