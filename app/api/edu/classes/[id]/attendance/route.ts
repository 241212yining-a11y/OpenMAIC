import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { sameOriginRequest } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
  return globalThis.__openmaicEduPool;
}
type Actor = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };
async function resolveActor(principal: OwnerPrincipal): Promise<Actor | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Actor>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return result.rows.length === 1 ? result.rows[0] : null;
}
const idPattern = /^[0-9a-f-]{36}$/i;
const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  sessionDate: z.string().date().optional(),
  courseId: z.string().uuid().nullable().optional(),
}).strict();
const updateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mark'), sessionId: z.string().uuid(), studentMembershipId: z.string().uuid(), status: z.enum(['present','late','absent','leave']), note: z.string().trim().max(500).default('') }).strict(),
  z.object({ action: z.literal('close'), sessionId: z.string().uuid() }).strict(),
]);
async function canManageClass(actor: Actor, classId: string) {
  const result = await getPool().query(
    `SELECT c.id FROM edu_classes c
      WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
        AND ($3::text='school_admin' OR EXISTS(
          SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
            AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type='teacher'))`,
    [actor.organization_id,classId,actor.role,actor.id]);
  return Boolean(result.rows[0]);
}
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!idPattern.test(classId)) return ownerNotFound(new Headers());
  return withRequestOwner(request, async (principal, headers) => {
    try {
      const actor = await resolveActor(principal);
      if (!actor) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      if (!await canManageClass(actor,classId)) return ownerNotFound(headers);
      const [students,sessions] = await Promise.all([
        getPool().query(
          `SELECT m.id AS "membershipId",m.display_name AS "displayName"
             FROM edu_class_members cm JOIN edu_memberships m
               ON m.organization_id=cm.organization_id AND m.id=cm.membership_id
            WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student'
              AND m.role='student' AND m.status='active'
              AND m.identity_source IN ('school_sso','school_sis','school_managed')
              AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL
            ORDER BY m.display_name NULLS LAST,m.id`,
          [actor.organization_id,classId]),
        getPool().query(
          `SELECT s.id,s.title,s.session_date AS "sessionDate",s.status,s.created_at AS "createdAt",
                  s.closed_at AS "closedAt",s.course_id AS "courseId",
                  COUNT(r.student_membership_id)::int AS "markedCount",
                  COUNT(r.student_membership_id) FILTER(WHERE r.status='present')::int AS "presentCount",
                  COUNT(r.student_membership_id) FILTER(WHERE r.status='late')::int AS "lateCount",
                  COUNT(r.student_membership_id) FILTER(WHERE r.status='absent')::int AS "absentCount",
                  COUNT(r.student_membership_id) FILTER(WHERE r.status='leave')::int AS "leaveCount",
                  COALESCE(jsonb_agg(jsonb_build_object(
                    'studentMembershipId',r.student_membership_id,'status',r.status,'note',r.note,'markedAt',r.marked_at
                  )) FILTER(WHERE r.student_membership_id IS NOT NULL),'[]'::jsonb) AS records
             FROM edu_attendance_sessions s LEFT JOIN edu_attendance_records r
               ON r.organization_id=s.organization_id AND r.session_id=s.id
            WHERE s.organization_id=$1 AND s.class_id=$2
            GROUP BY s.id ORDER BY s.session_date DESC,s.created_at DESC LIMIT 30`,
          [actor.organization_id,classId]),
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({students:students.rows,sessions:sessions.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch(error) {
      console.error('[edu] attendance list failed',error);
      return ownerApiError('EDU_ATTENDANCE_UNAVAILABLE',503,'考勤模块暂不可用，请确认数据库迁移 021 已执行',headers);
    }
  });
}
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!idPattern.test(classId)) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request, async (principal,headers) => {
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=createSchema.safeParse(body.value);
    if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'请填写有效的考勤名称、日期和课程',headers);
    try {
      const actor=await resolveActor(principal);
      if(!actor)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      if(!await canManageClass(actor,classId))return ownerNotFound(headers);
      if(parsed.data.courseId){
        const assigned=await getPool().query(
          `SELECT 1 FROM edu_class_courses cc JOIN edu_courses c
             ON c.organization_id=cc.organization_id AND c.id=cc.course_id
            WHERE cc.organization_id=$1 AND cc.class_id=$2 AND cc.course_id=$3`,
          [actor.organization_id,classId,parsed.data.courseId]);
        if(!assigned.rows[0])return ownerApiError('COURSE_NOT_ASSIGNED',400,'所选课程未安排到当前班级',headers);
      }
      const created=await getPool().query(
        `INSERT INTO edu_attendance_sessions(organization_id,class_id,course_id,title,session_date,created_by_membership_id)
          VALUES($1,$2,$3,$4,COALESCE($5::date,CURRENT_DATE),$6)
          RETURNING id,title,session_date AS "sessionDate",status,created_at AS "createdAt"`,
        [actor.organization_id,classId,parsed.data.courseId??null,parsed.data.title,parsed.data.sessionDate??null,actor.id]);
      return withOwnerResponseHeaders(apiSuccess({session:created.rows[0]}),headers);
    } catch(error) {
      console.error('[edu] attendance session create failed',error);
      return ownerApiError('EDU_ATTENDANCE_CREATE_FAILED',503,'无法创建考勤场次，请检查数据库迁移 021',headers);
    }
  });
}
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!idPattern.test(classId)) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request, async (principal,headers) => {
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=updateSchema.safeParse(body.value);
    if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'考勤操作参数无效',headers);
    try {
      const actor=await resolveActor(principal);
      if(!actor)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      if(!await canManageClass(actor,classId))return ownerNotFound(headers);
      if(parsed.data.action==='close'){
        const closed=await getPool().query(
          `UPDATE edu_attendance_sessions SET status='closed',closed_by_membership_id=$4,closed_at=now(),updated_at=now()
            WHERE organization_id=$1 AND class_id=$2 AND id=$3 AND status='open'
            RETURNING id,status,closed_at AS "closedAt"`,
          [actor.organization_id,classId,parsed.data.sessionId,actor.id]);
        if(!closed.rows[0])return ownerApiError('ATTENDANCE_SESSION_CLOSED',409,'考勤场次不存在或已经结束',headers);
        return withOwnerResponseHeaders(apiSuccess({session:closed.rows[0]}),headers);
      }
      const marked=await getPool().query(
        `INSERT INTO edu_attendance_records
          (organization_id,session_id,class_id,student_membership_id,status,note,marked_by_membership_id)
          SELECT s.organization_id,s.id,s.class_id,cm.membership_id,$5,$6,$7
            FROM edu_attendance_sessions s
            JOIN edu_class_members cm ON cm.organization_id=s.organization_id AND cm.class_id=s.class_id
              AND cm.membership_id=$4 AND cm.member_type='student'
            JOIN edu_memberships student ON student.organization_id=cm.organization_id
              AND student.id=cm.membership_id AND student.role='student' AND student.status='active'
              AND student.identity_source IN ('school_sso','school_sis','school_managed')
              AND student.identity_issuer IS NOT NULL AND student.identity_subject IS NOT NULL AND student.identity_verified_at IS NOT NULL
           WHERE s.organization_id=$1 AND s.class_id=$2 AND s.id=$3 AND s.status='open'
          ON CONFLICT(session_id,student_membership_id) DO UPDATE SET
            status=EXCLUDED.status,note=EXCLUDED.note,marked_by_membership_id=EXCLUDED.marked_by_membership_id,marked_at=now()
          RETURNING session_id AS "sessionId",student_membership_id AS "studentMembershipId",status,note,marked_at AS "markedAt"`,
        [actor.organization_id,classId,parsed.data.sessionId,parsed.data.studentMembershipId,parsed.data.status,parsed.data.note,actor.id]);
      if(!marked.rows[0])return ownerApiError('ATTENDANCE_MARK_FORBIDDEN',404,'学生不属于当前班级，或考勤场次已经结束',headers);
      return withOwnerResponseHeaders(apiSuccess({record:marked.rows[0]}),headers);
    } catch(error) {
      console.error('[edu] attendance update failed',error);
      return ownerApiError('EDU_ATTENDANCE_UPDATE_FAILED',503,'更新考勤失败，请确认数据库迁移 021 已执行',headers);
    }
  });
}
