import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import {
  ownerApiError,
  ownerNotFound,
  withOwnerResponseHeaders,
} from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { apiSuccess } from '@/lib/server/api-response';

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
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}

type Membership = {
  id: string;
  organization_id: string;
  role: 'teacher' | 'school_admin';
};

async function resolveMembership(principal: OwnerPrincipal): Promise<Membership | null> {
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

const decisionSchema = z.object({
  decision: z.enum(['submit', 'approve', 'return']),
});
type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) {
      return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    }
    const parsed = decisionSchema.safeParse(body.value);
    if (!parsed.success) {
      return ownerApiError('INVALID_INPUT', 400, '请选择有效的课程审核操作', responseHeaders);
    }

    try {
      const actor = await resolveMembership(principal);
      if (!actor) {
        return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号没有有效的学校教师或管理员身份', responseHeaders);
      }

      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const result = await client.query<{
          id: string;
          owner_membership_id: string;
          status: 'draft' | 'review' | 'published' | 'archived';
          native_stage_id: string | null;
          owner_upstream_user_id: string;
          native_owner_id: string | null;
          native_is_public: boolean | null;
        }>(
          `SELECT c.id, c.owner_membership_id, c.status, c.native_stage_id,
                  owner.upstream_user_id AS owner_upstream_user_id,
                  stage_meta.owner_id AS native_owner_id,
                  stage_meta.is_public AS native_is_public
             FROM edu_courses c
             JOIN edu_memberships owner
               ON owner.organization_id = c.organization_id
              AND owner.id = c.owner_membership_id
             LEFT JOIN stage_meta ON stage_meta.stage_id = c.native_stage_id
            WHERE c.organization_id = $1 AND c.id = $2
            FOR UPDATE OF c`,
          [actor.organization_id, id],
        );
        const course = result.rows[0];
        if (!course) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }
        if (
          !course.native_stage_id ||
          course.native_owner_id !== course.owner_upstream_user_id ||
          course.native_is_public !== false
        ) {
          await client.query('ROLLBACK');
          return ownerApiError(
            'NATIVE_CLASSROOM_NOT_PRIVATE',
            409,
            '原生课堂缺失或不属于课程创建者，或课堂未处于私有状态，暂不能审核发布',
            responseHeaders,
          );
        }

        let nextStatus: 'draft' | 'review' | 'published';
        if (parsed.data.decision === 'submit') {
          if (actor.role !== 'teacher' || course.owner_membership_id !== actor.id) {
            await client.query('ROLLBACK');
            return ownerApiError('COURSE_REVIEW_FORBIDDEN', 403, '只有课程创建教师可以提交审核', responseHeaders);
          }
          if (course.status !== 'draft') {
            await client.query('ROLLBACK');
            return ownerApiError('COURSE_STATE_CONFLICT', 409, '只有草稿课程可以提交审核', responseHeaders);
          }
          nextStatus = 'review';
        } else {
          if (actor.role !== 'school_admin') {
            await client.query('ROLLBACK');
            return ownerApiError('SCHOOL_ADMIN_REQUIRED', 403, '课程审核和批准仅限学校管理员', responseHeaders);
          }
          if (course.status !== 'review') {
            await client.query('ROLLBACK');
            return ownerApiError('COURSE_STATE_CONFLICT', 409, '只有待审核课程可以批准或退回', responseHeaders);
          }
          nextStatus = parsed.data.decision === 'approve' ? 'published' : 'draft';
        }

        await client.query(
          `UPDATE edu_courses
              SET status = $3, updated_at = now()
            WHERE organization_id = $1 AND id = $2`,
          [actor.organization_id, id, nextStatus],
        );
        await client.query('COMMIT');
        return withOwnerResponseHeaders(apiSuccess({ courseId: id, status: nextStatus }), responseHeaders);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] course approval transition failed', error);
      return ownerApiError('EDU_COURSE_APPROVAL_FAILED', 503, '课程审核状态更新失败，请检查学校数据库配置', responseHeaders);
    }
  });
}
