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
    `SELECT m.id, m.organization_id, m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return r.rows.length === 1 ? r.rows[0] : null;
}
type Params = { params: Promise<{ id: string }> };
const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
async function classAccess(principal: OwnerPrincipal, school: School, classId: string) {
  const r = await getPool().query(
    `SELECT c.id, (c.created_by=$3 OR EXISTS (
       SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
        AND cm.class_id=c.id AND cm.membership_id=$2 AND cm.member_type='teacher'
     )) AS "isClassTeacher"
     FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$4 AND c.status='active'`,
    [school.organization_id, school.id, principal.ownerId, classId]);
  return { exists: Boolean(r.rows[0]), allowed: school.role === 'school_admin' || Boolean(r.rows[0]?.isClassTeacher) };
}
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, headers) => {
    if (!validId(id)) return ownerNotFound(headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const access = await classAccess(principal,school,id);
      if (!access.exists) return ownerNotFound(headers);
      if (!access.allowed) return ownerApiError('CLASS_ACCESS_FORBIDDEN',403,'只有班级任课教师或学校管理员可以查看课程安排',headers);
      const r = await getPool().query(
        `SELECT c.id AS "courseId",c.title,c.subject,c.grade_label AS "grade",
          c.duration_minutes AS "durationMinutes",c.status,cc.created_at AS "assignedAt",
          EXISTS (SELECT 1 FROM edu_class_course_publications p
            WHERE p.organization_id=cc.organization_id AND p.class_id=cc.class_id
              AND p.course_id=cc.course_id) AS "isPublishedToClass",
          v.version_number AS "latestVersion"
         FROM edu_class_courses cc JOIN edu_courses c
          ON c.organization_id=cc.organization_id AND c.id=cc.course_id
         LEFT JOIN LATERAL (SELECT version_number FROM edu_course_versions
          WHERE organization_id=c.organization_id AND course_id=c.id
          ORDER BY version_number DESC LIMIT 1) v ON true
         WHERE cc.organization_id=$1 AND cc.class_id=$2 ORDER BY cc.created_at DESC LIMIT 200`,
        [school.organization_id,id]);
      return withOwnerResponseHeaders(apiSuccess({courses:r.rows}),headers);
    } catch (e) {
      console.error('[edu] class courses read failed',e);
      return ownerApiError('EDU_CLASS_COURSES_UNAVAILABLE',503,'无法读取班级课程安排，请检查数据库迁移',headers);
    }
  });
}
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal,headers) => {
    if (!validId(id)) return ownerNotFound(headers);
    const body = await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed = z.object({courseId:z.string().uuid()}).safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT',400,'课程编号无效',headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const cls = await client.query(
          `SELECT c.id,(c.created_by=$3 OR EXISTS (SELECT 1 FROM edu_class_members cm
           WHERE cm.organization_id=c.organization_id AND cm.class_id=c.id
           AND cm.membership_id=$2 AND cm.member_type='teacher')) AS "isClassTeacher"
           FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$4 AND c.status='active' FOR UPDATE`,
          [school.organization_id,school.id,principal.ownerId,id]);
        if (!cls.rows[0]) { await client.query('ROLLBACK'); return ownerNotFound(headers); }
        if (school.role!=='school_admin' && !cls.rows[0].isClassTeacher) {
          await client.query('ROLLBACK'); return ownerApiError('CLASS_ACCESS_FORBIDDEN',403,'只有班级任课教师或学校管理员可以安排课程',headers);
        }
        const course = await client.query(
          `SELECT owner_membership_id FROM edu_courses WHERE organization_id=$1 AND id=$2 AND status<>'archived' FOR UPDATE`,
          [school.organization_id,parsed.data.courseId]);
        if (!course.rows[0]) { await client.query('ROLLBACK'); return ownerApiError('COURSE_NOT_FOUND',404,'找不到本校可安排的课程',headers); }
        if (school.role!=='school_admin' && course.rows[0].owner_membership_id!==school.id) {
          await client.query('ROLLBACK'); return ownerApiError('COURSE_ASSIGNMENT_FORBIDDEN',403,'教师只能安排自己创建的课程；学校管理员可安排全校课程',headers);
        }
        const inserted = await client.query(
          `INSERT INTO edu_class_courses(organization_id,class_id,course_id,assigned_by)
           VALUES($1,$2,$3,$4) ON CONFLICT(class_id,course_id) DO NOTHING RETURNING course_id`,
          [school.organization_id,id,parsed.data.courseId,principal.ownerId]);
        await client.query('COMMIT');
        return withOwnerResponseHeaders(apiSuccess({assigned:inserted.rowCount===1,courseId:parsed.data.courseId}),headers);
      } catch(e) { await client.query('ROLLBACK').catch(()=>undefined); throw e; }
      finally { client.release(); }
    } catch(e) {
      console.error('[edu] class course assignment failed',e);
      return ownerApiError('EDU_CLASS_COURSE_ASSIGN_FAILED',503,'无法安排课程，请检查学校数据库配置',headers);
    }
  });
}
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal,headers) => {
    if (!validId(id)) return ownerNotFound(headers);
    const body = await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed = z.object({courseId:z.string().uuid()}).safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT',400,'课程编号无效',headers);
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const cls = await client.query(
          `SELECT c.id,(c.created_by=$3 OR EXISTS (SELECT 1 FROM edu_class_members cm
           WHERE cm.organization_id=c.organization_id AND cm.class_id=c.id
           AND cm.membership_id=$2 AND cm.member_type='teacher')) AS "isClassTeacher"
           FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$4 AND c.status='active' FOR UPDATE`,
          [school.organization_id,school.id,principal.ownerId,id]);
        if (!cls.rows[0]) { await client.query('ROLLBACK'); return ownerNotFound(headers); }
        if (school.role!=='school_admin' && !cls.rows[0].isClassTeacher) {
          await client.query('ROLLBACK'); return ownerApiError('CLASS_ACCESS_FORBIDDEN',403,'只有班级任课教师或学校管理员可以调整课程安排',headers);
        }
        const course = await client.query(
          `SELECT owner_membership_id FROM edu_courses WHERE organization_id=$1 AND id=$2 FOR UPDATE`,
          [school.organization_id,parsed.data.courseId]);
        if (!course.rows[0]) { await client.query('ROLLBACK'); return ownerNotFound(headers); }
        if (school.role!=='school_admin' && course.rows[0].owner_membership_id!==school.id) {
          await client.query('ROLLBACK'); return ownerApiError('COURSE_ASSIGNMENT_FORBIDDEN',403,'教师只能调整自己创建课程的班级安排',headers);
        }
        const removed = await client.query(
          `DELETE FROM edu_class_courses WHERE organization_id=$1 AND class_id=$2 AND course_id=$3 RETURNING course_id`,
          [school.organization_id,id,parsed.data.courseId]);
        await client.query('COMMIT');
        return withOwnerResponseHeaders(apiSuccess({removed:removed.rowCount===1}),headers);
      } catch(e) { await client.query('ROLLBACK').catch(()=>undefined); throw e; }
      finally { client.release(); }
    } catch(e) {
      console.error('[edu] class course assignment removal failed',e);
      return ownerApiError('EDU_CLASS_COURSE_REMOVE_FAILED',503,'无法调整课程安排，请检查学校数据库配置',headers);
    }
  });
}
