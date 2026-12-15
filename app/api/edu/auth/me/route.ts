import 'server-only';

import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { getEduPool } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (principal.kind !== 'user' || principal.assurance !== 'verified') {
      return ownerApiError('EDU_LOGIN_REQUIRED', 401, '请先使用学校账号登录', responseHeaders);
    }
    try {
      const result = await getEduPool().query(
        `SELECT m.id AS "membershipId", m.display_name AS "displayName",
                m.role, m.organization_id AS "organizationId", o.name AS "schoolName",
                a.username, a.must_change_password AS "mustChangePassword"
           FROM edu_memberships AS m
           JOIN edu_auth_accounts AS a
             ON a.organization_id = m.organization_id AND a.membership_id = m.id
           JOIN edu_organizations AS o ON o.id = m.organization_id
          WHERE m.upstream_user_id = $1
            AND m.status = 'active' AND a.status = 'active' AND o.status = 'active'
          LIMIT 2`,
        [principal.ownerId],
      );
      if (result.rows.length !== 1) {
        return ownerApiError('EDU_ACCOUNT_NOT_FOUND', 403, '当前账号未绑定有效的学校账号', responseHeaders);
      }
      const row = result.rows[0] as Record<string, unknown>;
      const response = apiSuccess({
        account: {
          displayName: row.displayName,
          role: row.role,
          schoolName: row.schoolName,
          username: row.username,
          mustChangePassword: row.mustChangePassword,
        },
      });
      response.headers.set('Cache-Control', 'no-store');
      return withOwnerResponseHeaders(response, responseHeaders);
    } catch (error) {
      console.error('[edu] account session lookup failed', error);
      return ownerApiError('EDU_AUTH_UNAVAILABLE', 503, '学校账号服务暂不可用', responseHeaders);
    }
  });
}
