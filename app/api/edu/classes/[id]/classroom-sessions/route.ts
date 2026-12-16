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
  globalThis.__openmaicEduPool ??= new Pool({
    connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}

type Actor = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };
async function resolveActor(principal: OwnerPrincipal): Promise<Actor | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Actor>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}
const uuid = z.string().uuid();
const commandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'), courseId: uuid, title: z.string().trim().min(1).max(160),
    allowForwardSkip: z.boolean().default(true),
    allowFreeNavigation: z.boolean().default(true),
    requireQuizCompletion: z.boolean().default(false),
  }).strict(),
  z.object({ action: z.enum(['start','pause','resume','end']), sessionId: uuid }).strict(),
]);
async function canManageClass(actor: Actor, classId: string) {
  const result = await getPool().query(
    `SELECT 1 FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
      AND ($3::text='school_admin' OR EXISTS(
        SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
          AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type='teacher'))`,
    [actor.organization_id,classId,actor.role,actor.id],
  );
  return Boolean(result.rows[0]);
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!uuid.safeParse(classId).success) return ownerNotFound(new Headers());
  return withRequestOwner(request, async (principal, headers) => {
    try {
      const actor = await resolveActor(principal);
      if (!actor) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      if (!await canManageClass(actor,classId)) return ownerNotFound(headers);
      const result = await getPool().query(
        `SELECT s.id,s.course_id AS "courseId",s.native_stage_id AS "stageId",s.title,s.status,
                 s.started_at AS "startedAt",s.ended_at AS "endedAt",s.created_at AS "createdAt",
                s.allow_forward_skip AS "allowForwardSkip",
                s.allow_free_navigation AS "allowFreeNavigation",
                s.require_quiz_completion AS "requireQuizCompletion",
                c.title AS "courseTitle"
           FROM edu_live_classroom_sessions s
           JOIN edu_courses c ON c.organization_id=s.organization_id AND c.id=s.course_id
          WHERE s.organization_id=$1 AND s.class_id=$2
          ORDER BY s.created_at DESC LIMIT 30`,
        [actor.organization_id,classId],
      );
      const response = withOwnerResponseHeaders(apiSuccess({ sessions: result.rows }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] live classroom list failed',error);
      return ownerApiError('EDU_LIVE_CLASSROOM_UNAVAILABLE',503,'课堂管理暂不可用，请确认数据库迁移 022、023 已执行',headers);
    }
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: classId } = await params;
  if (!uuid.safeParse(classId).success) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request, async (principal,headers) => {
    const body = await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed = commandSchema.safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT',400,'课堂操作参数无效',headers);
    try {
      const actor = await resolveActor(principal);
      if (!actor) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      if (!await canManageClass(actor,classId)) return ownerNotFound(headers);

      if (parsed.data.action === 'create') {
        const course = await getPool().query<{ native_stage_id: string; title: string }>(
          `SELECT c.native_stage_id,c.title FROM edu_courses c
             JOIN edu_class_courses a ON a.organization_id=c.organization_id AND a.course_id=c.id AND a.class_id=$2
             JOIN edu_class_course_publications p ON p.organization_id=a.organization_id AND p.class_id=a.class_id AND p.course_id=a.course_id
            WHERE c.organization_id=$1 AND c.id=$3 AND c.status='published'
              AND c.native_stage_id IS NOT NULL`,
          [actor.organization_id,classId,parsed.data.courseId],
        );
        if (!course.rows[0]) return ownerApiError('COURSE_NOT_PUBLISHED',409,'只能为已审核并向当前班级正式发布的课程创建课堂',headers);
        const created = await getPool().query(
          `WITH new_session AS (
             INSERT INTO edu_live_classroom_sessions
               (organization_id,class_id,course_id,native_stage_id,title,created_by_membership_id,
                allow_forward_skip,allow_free_navigation,require_quiz_completion)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING id,organization_id,class_id,course_id,native_stage_id,title,status,created_at,
                       allow_forward_skip,allow_free_navigation,require_quiz_completion
           ), audit AS (
             INSERT INTO edu_live_classroom_events(organization_id,class_id,session_id,event_type,actor_membership_id)
             SELECT organization_id,class_id,id,'created',$6 FROM new_session
             RETURNING session_id
           )
           SELECT s.id,s.course_id AS "courseId",s.native_stage_id AS "stageId",s.title,s.status,s.created_at AS "createdAt"
             FROM new_session s JOIN audit a ON a.session_id=s.id`,
          [actor.organization_id,classId,parsed.data.courseId,course.rows[0].native_stage_id,parsed.data.title,actor.id,
           parsed.data.allowForwardSkip,parsed.data.allowFreeNavigation,parsed.data.requireQuizCompletion],
        );
        return withOwnerResponseHeaders(apiSuccess({ session: created.rows[0] }),headers);
      }

      const transitions: Record<string,string> = {
        start: "status='live',started_at=COALESCE(started_at,now()),started_by_membership_id=$4",
        pause: "status='paused'",
        resume: "status='live'",
        end: "status='ended',ended_at=now(),ended_by_membership_id=$4",
      };
      const allowed: Record<string,string> = {
        start: "status='draft'",
        pause: "status='live'",
        resume: "status='paused'",
        end: "status IN ('live','paused','draft')",
      };
      const eventType = ({ start: 'started', pause: 'paused', resume: 'resumed', end: 'ended' } as const)[parsed.data.action];
      const update = await getPool().query(
        `WITH changed AS (
           UPDATE edu_live_classroom_sessions SET ${transitions[parsed.data.action]},updated_at=now()
            WHERE organization_id=$1 AND class_id=$2 AND id=$3 AND ${allowed[parsed.data.action]}
            RETURNING id,organization_id,class_id,course_id,native_stage_id,title,status,started_at,ended_at
         ), audit AS (
           INSERT INTO edu_live_classroom_events(organization_id,class_id,session_id,event_type,actor_membership_id)
           SELECT organization_id,class_id,id,$5,$4 FROM changed
           RETURNING session_id
         )
         SELECT s.id,s.course_id AS "courseId",s.native_stage_id AS "stageId",s.title,s.status,
                s.started_at AS "startedAt",s.ended_at AS "endedAt"
           FROM changed s JOIN audit a ON a.session_id=s.id`,
        [actor.organization_id,classId,parsed.data.sessionId,actor.id,eventType],
      );
      if (!update.rows[0]) return ownerApiError('CLASSROOM_TRANSITION_CONFLICT',409,'课堂状态已变化或不允许此操作，请刷新后重试',headers);
      return withOwnerResponseHeaders(apiSuccess({ session: update.rows[0] }),headers);
    } catch (error) {
      console.error('[edu] live classroom command failed',error);
      return ownerApiError('EDU_LIVE_CLASSROOM_COMMAND_FAILED',503,'课堂操作失败，请检查迁移 022、023 和课程安排',headers);
    }
  });
}
