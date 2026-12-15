import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  generateTemporaryPassword,
  getEduPool,
  hashManagedPassword,
  newOpaqueId,
  normalizeUsername,
  resolveSchoolAdmin,
  sameOriginRequest,
} from '@/lib/server/edu/managed-accounts';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  username: z.string().trim().regex(/^[A-Za-z0-9._-]{3,64}$/),
  displayName: z.string().trim().min(1).max(100),
  role: z.enum(['teacher', 'student']),
});

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const admin = await resolveSchoolAdmin(principal);
    if (!admin) {
      return ownerApiError(
        'SCHOOL_ADMIN_REQUIRED',
        403,
        '仅学校管理员可以管理本校账号',
        responseHeaders,
      );
    }
    try {
      const result = await getEduPool().query(
        `SELECT m.id AS "membershipId", m.display_name AS "displayName",
                m.role, m.status, a.username, a.must_change_password AS "mustChangePassword",
                a.status AS "accountStatus", a.created_at AS "createdAt"
           FROM edu_memberships AS m
           LEFT JOIN edu_auth_accounts AS a
             ON a.organization_id = m.organization_id AND a.membership_id = m.id
          WHERE m.organization_id = $1
            AND m.role IN ('teacher', 'student', 'school_admin')
          ORDER BY m.role, m.display_name, a.username
          LIMIT 1000`,
        [admin.organization_id],
      );
      return withOwnerResponseHeaders(
        NextResponse.json(
          { accounts: result.rows },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        ),
        responseHeaders,
      );
    } catch (error) {
      console.error('[edu] managed account list failed', error);
      return ownerApiError('EDU_ACCOUNT_LIST_FAILED', 503, '账号列表暂不可用', responseHeaders);
    }
  });
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) return NextResponse.json({ error: '请求来源校验失败' }, { status: 403 });
  const body = await readJsonBody(request, MAX_START_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: body.message }, { status: body.status });
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: '账号信息格式不正确' }, { status: 400 });

  return withRequestOwner(request, async (principal, responseHeaders) => {
    const admin = await resolveSchoolAdmin(principal);
    if (!admin) {
      return ownerApiError(
        'SCHOOL_ADMIN_REQUIRED',
        403,
        '仅学校管理员可以创建本校教师或学生账号',
        responseHeaders,
      );
    }
    const membershipId = newOpaqueId();
    const accountId = newOpaqueId();
    const username = parsed.data.username.trim();
    const usernameNormalized = normalizeUsername(username);
    const temporaryPassword = generateTemporaryPassword();
    const credentials = await hashManagedPassword(temporaryPassword);
    const upstreamUserId = `edu-managed:${admin.organization_id}:${accountId}`;
    const issuer = `urn:openmaic-edu:managed:${admin.organization_id}`;
    const client = await getEduPool().connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO edu_memberships
           (id, organization_id, upstream_user_id, display_name, role, status,
            identity_source, identity_issuer, identity_subject, identity_verified_at, identity_synced_at)
         VALUES ($1, $2, $3, $4, $5, 'active', 'school_managed', $6, $7, now(), now())`,
        [
          membershipId,
          admin.organization_id,
          upstreamUserId,
          parsed.data.displayName.trim(),
          parsed.data.role,
          issuer,
          accountId,
        ],
      );
      await client.query(
        `INSERT INTO edu_auth_accounts
           (id, organization_id, membership_id, username, username_normalized,
            password_salt, password_hash, must_change_password, status, created_by_membership_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, 'active', $8)`,
        [
          accountId,
          admin.organization_id,
          membershipId,
          username,
          usernameNormalized,
          credentials.salt,
          credentials.hash,
          admin.id,
        ],
      );
      await client.query(
        `INSERT INTO edu_account_audit_events
           (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
         VALUES ($1, $2, $3, 'account.created', 'success', $4::jsonb)`,
        [
          admin.organization_id,
          admin.id,
          membershipId,
          JSON.stringify({ username, role: parsed.data.role }),
        ],
      );
      await client.query('COMMIT');
      const response = NextResponse.json(
        {
          success: true,
          account: {
            membershipId,
            username,
            displayName: parsed.data.displayName.trim(),
            role: parsed.data.role,
          },
          temporaryPassword,
          mustChangePassword: true,
          notice: '临时密码仅显示本次，请通过学校认可的安全渠道交付给用户。',
        },
        { status: 201 },
      );
      response.headers.set('Cache-Control', 'no-store');
      return withOwnerResponseHeaders(response, responseHeaders);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if ((error as { code?: string })?.code === '23505') {
        return ownerApiError('USERNAME_ALREADY_EXISTS', 409, '本校用户名已存在', responseHeaders);
      }
      console.error('[edu] managed account provisioning failed', error);
      return ownerApiError(
        'EDU_ACCOUNT_CREATE_FAILED',
        503,
        '账号创建失败，请检查数据库迁移和账号服务配置',
        responseHeaders,
      );
    } finally {
      client.release();
    }
  });
}
