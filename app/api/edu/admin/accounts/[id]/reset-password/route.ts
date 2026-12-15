import 'server-only';

import { NextResponse } from 'next/server';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  generateTemporaryPassword,
  getEduPool,
  hashManagedPassword,
  resolveSchoolAdmin,
  sameOriginRequest,
} from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  if (!sameOriginRequest(request)) return NextResponse.json({ error: '请求来源校验失败' }, { status: 403 });
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const admin = await resolveSchoolAdmin(principal);
    if (!admin) {
      return ownerApiError(
        'SCHOOL_ADMIN_REQUIRED',
        403,
        '仅学校管理员可以重置本校账号密码',
        responseHeaders,
      );
    }
    const { id: targetMembershipId } = await params;
    const temporaryPassword = generateTemporaryPassword();
    const credentials = await hashManagedPassword(temporaryPassword);
    const client = await getEduPool().connect();
    try {
      await client.query('BEGIN');
      const target = await client.query<{ account_id: string; username: string }>(
        `SELECT a.id AS account_id, a.username
           FROM edu_auth_accounts AS a
           JOIN edu_memberships AS m
             ON m.organization_id = a.organization_id AND m.id = a.membership_id
          WHERE a.organization_id = $1 AND m.id = $2
            AND m.status = 'active' AND a.status <> 'disabled'
          FOR UPDATE OF a`,
        [admin.organization_id, targetMembershipId],
      );
      const account = target.rows[0];
      if (!account) {
        await client.query('ROLLBACK');
        return ownerApiError('ACCOUNT_NOT_FOUND', 404, '本校账号不存在或已停用', responseHeaders);
      }
      await client.query(
        `UPDATE edu_auth_accounts
            SET password_salt = $2, password_hash = $3,
                must_change_password = true, status = 'active', failed_login_attempts = 0,
                locked_until = NULL, password_changed_at = NULL, updated_at = now()
          WHERE id = $1`,
        [account.account_id, credentials.salt, credentials.hash],
      );
      await client.query(
        `UPDATE edu_auth_sessions SET revoked_at = now()
          WHERE organization_id = $1 AND account_id = $2 AND revoked_at IS NULL`,
        [admin.organization_id, account.account_id],
      );
      await client.query(
        `INSERT INTO edu_account_audit_events
           (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
         VALUES ($1, $2, $3, 'password.reset', 'success', $4::jsonb)`,
        [
          admin.organization_id,
          admin.id,
          targetMembershipId,
          JSON.stringify({ username: account.username, sessionsRevoked: true }),
        ],
      );
      await client.query('COMMIT');
      const response = NextResponse.json(
        {
          success: true,
          username: account.username,
          temporaryPassword,
          mustChangePassword: true,
          sessionsRevoked: true,
          notice: '临时密码仅显示本次，请通过学校认可的安全渠道交付给用户。',
        },
        { status: 200 },
      );
      response.headers.set('Cache-Control', 'no-store');
      return withOwnerResponseHeaders(response, responseHeaders);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('[edu] managed password reset failed', error);
      return ownerApiError('EDU_PASSWORD_RESET_FAILED', 503, '密码重置失败，请稍后重试', responseHeaders);
    } finally {
      client.release();
    }
  });
}
