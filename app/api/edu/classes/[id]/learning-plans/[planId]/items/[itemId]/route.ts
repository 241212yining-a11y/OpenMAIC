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

const inputSchema = z.object({
  status: z.enum(['completed', 'skipped']),
  completionNote: z.string().trim().max(2000).default(''),
}).strict();
const isUuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; planId: string; itemId: string }> },
) {
  const { id: classId, planId, itemId } = await params;
  if (![classId, planId, itemId].every(isUuid)) return ownerNotFound(new Headers());
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED', 403, '请求来源校验失败', new Headers());

  return withRequestOwner(request, async (principal, headers) => {
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, headers);
    const parsed = inputSchema.safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT', 400, '学习计划执行记录格式无效', headers);

    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '需要已验证的学校教师身份', headers);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const plan = await client.query(
          `SELECT p.id,p.status
             FROM edu_student_learning_plans p
             JOIN edu_classes c ON c.organization_id=p.organization_id AND c.id=p.class_id AND c.status='active'
             JOIN edu_class_members student_member ON student_member.organization_id=p.organization_id
               AND student_member.class_id=p.class_id AND student_member.membership_id=p.student_membership_id
               AND student_member.member_type='student'
             JOIN edu_memberships student ON student.organization_id=p.organization_id AND student.id=p.student_membership_id
               AND student.role='student' AND student.status='active'
               AND student.identity_source IN ('school_sso','school_sis','school_managed')
               AND student.identity_issuer IS NOT NULL AND student.identity_subject IS NOT NULL
               AND student.identity_verified_at IS NOT NULL
            WHERE p.organization_id=$1 AND p.class_id=$2 AND p.id=$3
              AND ($4::text='school_admin' OR EXISTS (
                SELECT 1 FROM edu_class_members teacher
                 WHERE teacher.organization_id=p.organization_id AND teacher.class_id=p.class_id
                   AND teacher.membership_id=$5 AND teacher.member_type='teacher'))
            FOR UPDATE OF p`,
          [school.organization_id, classId, planId, school.role, school.id],
        );
        if (!plan.rows[0] || plan.rows[0].status !== 'active') {
          await client.query('ROLLBACK');
          return ownerNotFound(headers);
        }

        const updated = await client.query(
          `UPDATE edu_student_learning_plan_items i
              SET status=$5,completion_note=$6,completed_at=now()
             WHERE i.organization_id=$1 AND i.plan_id=$2 AND i.id=$3
               AND i.status='planned'
               AND EXISTS (
                 SELECT 1 FROM edu_student_learning_plans p
                  WHERE p.organization_id=i.organization_id AND p.id=i.plan_id
                    AND p.class_id=$4 AND p.status='active'
               )
            RETURNING i.id,i.status,i.completed_at AS "completedAt",i.completion_note AS "completionNote"`,
          [school.organization_id, planId, itemId, classId, parsed.data.status, parsed.data.completionNote],
        );
        if (!updated.rows[0]) {
          await client.query('ROLLBACK');
          return ownerApiError('PLAN_ITEM_NOT_PENDING', 409, '该计划项不存在或已记录完成状态，不能重复提交', headers);
        }

        const remaining = await client.query(
          `SELECT count(*)::int AS count FROM edu_student_learning_plan_items
            WHERE organization_id=$1 AND plan_id=$2 AND status='planned'`,
          [school.organization_id, planId],
        );
        if (remaining.rows[0].count === 0) {
          await client.query(
            `UPDATE edu_student_learning_plans SET status='completed',updated_at=now()
              WHERE organization_id=$1 AND id=$2 AND status='active'`,
            [school.organization_id, planId],
          );
        }
        await client.query('COMMIT');
        const response = withOwnerResponseHeaders(apiSuccess({
          item: updated.rows[0],
          planStatus: remaining.rows[0].count === 0 ? 'completed' : 'active',
          remainingItems: remaining.rows[0].count,
        }), headers);
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] learning plan item update failed', error);
      return ownerApiError('LEARNING_PLAN_ITEM_UPDATE_FAILED', 503, '记录学习计划执行情况失败，请稍后重试', headers);
    }
  });
}
