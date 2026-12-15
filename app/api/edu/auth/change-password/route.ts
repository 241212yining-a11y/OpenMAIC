import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  getEduPool,
  hashManagedPassword,
  hashSessionToken,
  sameOriginRequest,
  validatePasswordPolicy,
  verifyManagedPassword,
  writeAccountAudit,
} from '@/lib/server/edu/managed-accounts';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
});

function readSessionToken(request: Request): string | null {
  const raw = request.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === 'openmaic_edu_session') return value.join('=') || null;
  }
  return null;
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) return NextResponse.json({ error: '请求来源校验失败' }, { status: 403 });
  const body = await readJsonBody(request, MAX_START_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: body.message }, { status: body.status });
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: '密码格式不正确' }, { status: 400 });

  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (principal.kind !== 'user' || principal.assurance !== 'verified') {
      return ownerApiError('EDU_LOGIN_REQUIRED', 401, '请先登录', responseHeaders);
    }
    const token = readSessionToken(request);
    if (!token) return ownerApiError('EDU_SESSION_REQUIRED', 401, '登录状态无效，请重新登录', responseHeaders);
    const pool = getEduPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        account_id: string; organization_id: string; membership_id: string;
        username: string; password_salt: string; password_hash: string;
      }>(
        `SELECT a.id AS account_id, a.organization_id, m.id AS membership_id,
                a.username, a.password_salt, a.password_hash
           FROM edu_auth_accounts AS a
           JOIN edu_memberships AS m
             ON m.organization_id = a.organization_id AND m.id = a.membership_id
          WHERE m.upstream_user_id = $1 AND a.status = 'active' AND m.status = 'active'
          FOR UPDATE OF a`,
        [principal.ownerId],
      );
      const account = result.rows[0];
      if (
        !account ||
        !(await verifyManagedPassword(
          parsed.data.currentPassword,
          account.password_salt,
          account.password_hash,
        ))
      ) {
        await client.query('ROLLBACK');
        return ownerApiError('CURRENT_PASSWORD_INVALID', 403, '当前密码不正确', responseHeaders);
      }
      const policyError = validatePasswordPolicy(parsed.data.newPassword, account.username);
      if (policyError) {
        await client.query('ROLLBACK');
        return ownerApiError('PASSWORD_POLICY_FAILED', 400, policyError, responseHeaders);
      }
      const credentials = await hashManagedPassword(parsed.data.newPassword);
      await client.query(
        `UPDATE edu_auth_accounts
            SET password_salt = $2, password_hash = $3,
                must_change_password = false, failed_login_attempts = 0,
                locked_until = NULL, password_changed_at = now(), updated_at = now()
          WHERE id = $1`,
        [account.account_id, credentials.salt, credentials.hash],
      );
      await client.query(
        `UPDATE edu_auth_sessions SET revoked_at = now()
          WHERE organization_id = $1 AND account_id = $2
            AND token_hash <> $3 AND revoked_at IS NULL`,
        [account.organization_id, account.account_id, hashSessionToken(token)],
      );
      await client.query(
        `INSERT INTO edu_account_audit_events
           (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
         VALUES ($1, $2, $2, 'password.changed', 'success', '{}'::jsonb)`,
        [account.organization_id, account.membership_id],
      );
      await client.query('COMMIT');
      return withOwnerResponseHeaders(
        NextResponse.json(
          { success: true, mustChangePassword: false },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        ),
        responseHeaders,
      );
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('[edu] password change failed', error);
      return ownerApiError('EDU_PASSWORD_CHANGE_FAILED', 503, '密码修改失败，请稍后重试', responseHeaders);
    } finally {
      client.release();
    }
  });
}
