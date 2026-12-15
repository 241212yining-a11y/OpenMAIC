import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  getEduPool,
  resolveSchoolAdmin,
  sameOriginRequest,
} from '@/lib/server/edu/managed-accounts';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const schema = z.object({ status: z.enum(['active', 'disabled']) });

export async function POST(request: Request, { params }: Params) {
  if (!sameOriginRequest(request)) return NextResponse.json({ error: '请求来源校验失败' }, { status: 403 });
  const body = await readJsonBody(request, MAX_START_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: body.message }, { status: body.status });
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: '账号状态不正确' }, { status: 400 });

  return withRequestOwner(request, async (principal, responseHeaders) => {
    const admin = await resolveSchoolAdmin(principal);
    if (!admin) {
      return ownerApiError(
        'SCHOOL_ADMIN_REQUIRED',
        403,
        '仅学校管理员可以管理本校账号状态',
        responseHeaders,
      );
    }
    const { id: targetMembershipId } = await params;
    const client = await getEduPool().connect();
    try {
      await client.query('BEGIN');
      // Serialize school account-status changes so concurrent admin actions
      // cannot disable the last two administrators at the same time.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('edu-account-status'), hashtext($1))`,
        [admin.organization_id],
      );
      const target = await client.query<{ account_id: string; username: string; role: string }>(
        `SELECT a.id AS account_id, a.username, m.role
           FROM edu_auth_accounts AS a
           JOIN edu_memberships AS m
             ON m.organization_id = a.organization_id AND m.id = a.membership_id
          WHERE a.organization_id = $1 AND m.id = $2
          FOR UPDATE OF a, m`,
        [admin.organization_id, targetMembershipId],
      );
      const account = target.rows[0];
      if (!account) {
        await client.query('ROLLBACK');
        return ownerApiError('ACCOUNT_NOT_FOUND', 404, '本校账号不存在', responseHeaders);
      }
      const disabled = parsed.data.status === 'disabled';
      if (disabled && account.role === 'school_admin') {
        const activeAdmins = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
             FROM edu_memberships AS m
             JOIN edu_auth_accounts AS a
               ON a.organization_id = m.organization_id AND a.membership_id = m.id
            WHERE m.organization_id = $1 AND m.role = 'school_admin'
              AND m.status = 'active' AND a.status = 'active'`,
          [admin.organization_id],
        );
        if (Number(activeAdmins.rows[0]?.count ?? 0) <= 1) {
          await client.query('ROLLBACK');
          return ownerApiError('LAST_SCHOOL_ADMIN', 409, '不能停用本校最后一名有效管理员', responseHeaders);
        }
      }
      await client.query(
        `UPDATE edu_auth_accounts
            SET status = $3,
                failed_login_attempts = CASE WHEN $3 = 'active' THEN 0 ELSE failed_login_attempts END,
                locked_until = CASE WHEN $3 = 'active' THEN NULL ELSE locked_until END,
                updated_at = now()
          WHERE id = $1 AND organization_id = $2`,
        [account.account_id, admin.organization_id, parsed.data.status],
      );
      await client.query(
        `UPDATE edu_memberships SET status = $3 WHERE id = $1 AND organization_id = $2`,
        [targetMembershipId, admin.organization_id, parsed.data.status],
      );
      if (disabled) {
        // Re-enabling an account must not silently restore class access.
        await client.query(
          `DELETE FROM edu_class_members WHERE organization_id = $1 AND membership_id = $2`,
          [admin.organization_id, targetMembershipId],
        );
        await client.query(
          `UPDATE edu_auth_sessions SET revoked_at = now()
            WHERE organization_id = $1 AND account_id = $2 AND revoked_at IS NULL`,
          [admin.organization_id, account.account_id],
        );
      }
      await client.query(
        `INSERT INTO edu_account_audit_events
           (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
         VALUES ($1, $2, $3, $4, 'success', $5::jsonb)`,
        [
          admin.organization_id,
          admin.id,
          targetMembershipId,
          disabled ? 'account.disabled' : 'account.enabled',
          JSON.stringify({
            username: account.username,
            classMembershipsCleared: disabled,
            sessionsRevoked: disabled,
          }),
        ],
      );
      await client.query('COMMIT');
      return withOwnerResponseHeaders(
        NextResponse.json({
          success: true,
          status: parsed.data.status,
          classMembershipsCleared: disabled,
          sessionsRevoked: disabled,
        }),
        responseHeaders,
      );
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('[edu] managed account status change failed', error);
      return ownerApiError('EDU_ACCOUNT_STATUS_FAILED', 503, '账号状态更新失败，请稍后重试', responseHeaders);
    } finally {
      client.release();
    }
  });
}
