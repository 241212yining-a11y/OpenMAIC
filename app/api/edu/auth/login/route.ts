import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  generateSessionToken,
  getEduPool,
  hashSessionToken,
  normalizeUsername,
  sameOriginRequest,
  sessionCookie,
  sessionExpiry,
  verifyManagedPassword,
} from '@/lib/server/edu/managed-accounts';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  schoolCode: z.string().trim().min(1).max(80),
  username: z.string().trim().min(3).max(64),
  password: z.string().min(1).max(128),
});

export async function POST(request: Request) {
  if (process.env.EDU_MANAGED_AUTH_ENABLED?.trim().toLowerCase() !== 'true') {
    return NextResponse.json({ error: '学校账号登录尚未启用，请联系平台管理员。' }, { status: 503 });
  }
  if (!sameOriginRequest(request)) {
    return NextResponse.json({ error: '请求来源校验失败' }, { status: 403 });
  }
  const body = await readJsonBody(request, MAX_START_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: body.message }, { status: body.status });
  const parsed = loginSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: '学校代码、用户名或密码格式不正确' }, { status: 400 });
  }

  const pool = getEduPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{
      account_id: string;
      organization_id: string;
      membership_id: string;
      upstream_user_id: string;
      role: 'school_admin' | 'teacher' | 'student';
      account_status: string;
      membership_status: string;
      organization_status: string;
      password_salt: string;
      password_hash: string;
      failed_login_attempts: number;
      locked_until: Date | null;
      must_change_password: boolean;
    }>(
      `SELECT a.id AS account_id, a.organization_id, m.id AS membership_id,
              m.upstream_user_id, m.role, a.status AS account_status,
              m.status AS membership_status, o.status AS organization_status,
              a.password_salt, a.password_hash, a.failed_login_attempts,
              a.locked_until, a.must_change_password
         FROM edu_auth_accounts AS a
         JOIN edu_memberships AS m
           ON m.organization_id = a.organization_id AND m.id = a.membership_id
         JOIN edu_organizations AS o ON o.id = a.organization_id
        WHERE o.code = $1 AND a.username_normalized = $2
          AND m.identity_source = 'school_managed'
          AND m.identity_verified_at IS NOT NULL
        FOR UPDATE OF a`,
      [parsed.data.schoolCode.trim(), normalizeUsername(parsed.data.username)],
    );
    const account = result.rows[0];
    if (
      !account ||
      account.account_status !== 'active' ||
      account.membership_status !== 'active' ||
      account.organization_status !== 'active'
    ) {
      // Keep unknown/disabled usernames on the same password-hash work path
      // as known accounts to reduce account-enumeration timing differences.
      await verifyManagedPassword(
        parsed.data.password,
        Buffer.alloc(16).toString('base64url'),
        Buffer.alloc(64).toString('base64url'),
      );
      await client.query('ROLLBACK');
      return NextResponse.json({ error: '学校代码、用户名或密码错误' }, { status: 401 });
    }
    if (account.locked_until && new Date(account.locked_until).getTime() > Date.now()) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: '登录暂时受限，请稍后重试或联系学校管理员' }, { status: 429 });
    }

    const valid = await verifyManagedPassword(
      parsed.data.password,
      account.password_salt,
      account.password_hash,
    );
    if (!valid) {
      const attempts = Number(account.failed_login_attempts) + 1;
      await client.query(
        `UPDATE edu_auth_accounts
            SET failed_login_attempts = $2,
                locked_until = CASE WHEN $2 >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
                updated_at = now()
          WHERE id = $1`,
        [account.account_id, attempts],
      );
      await client.query('COMMIT');
      return NextResponse.json({ error: '学校代码、用户名或密码错误' }, { status: 401 });
    }

    await client.query(
      `UPDATE edu_auth_accounts
          SET failed_login_attempts = 0, locked_until = NULL, updated_at = now()
        WHERE id = $1`,
      [account.account_id],
    );
    const token = generateSessionToken();
    await client.query(
      `INSERT INTO edu_auth_sessions
         (token_hash, organization_id, account_id, membership_id, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        hashSessionToken(token),
        account.organization_id,
        account.account_id,
        account.membership_id,
        sessionExpiry(),
      ],
    );
    await client.query('COMMIT');

    const response = NextResponse.json(
      { success: true, mustChangePassword: account.must_change_password },
      { status: 200 },
    );
    response.headers.append('Set-Cookie', sessionCookie(token));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('[edu] managed account login failed', error);
    return NextResponse.json({ error: '登录服务暂不可用，请稍后重试' }, { status: 503 });
  } finally {
    client.release();
  }
}
