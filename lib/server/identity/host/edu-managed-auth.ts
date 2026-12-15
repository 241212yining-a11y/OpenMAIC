import 'server-only';

import { createHash } from 'node:crypto';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import type {
  OwnerAuthMethod,
  OwnerAuthMethodResult,
  OwnerAuthRequest,
  OwnerPrincipal,
} from '@/lib/server/identity/types';

export const EDU_SESSION_COOKIE = 'openmaic_edu_session';

type AuthRow = {
  upstream_user_id: string;
  account_id: string;
  membership_id: string;
  organization_id: string;
  role: 'school_admin' | 'teacher' | 'student';
  must_change_password: boolean;
};

function readCookie(headers: Headers, name: string): string | undefined {
  const raw = headers.get('cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

async function resolveSession(token: string): Promise<AuthRow | null> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  const { pool } = await getServerPersistenceProvider(connectionString);
  const result = await pool.query<AuthRow>(
    `SELECT m.upstream_user_id, a.id AS account_id, m.id AS membership_id,
            m.organization_id, m.role, a.must_change_password
       FROM edu_auth_sessions AS s
       JOIN edu_auth_accounts AS a
         ON a.organization_id = s.organization_id AND a.id = s.account_id
       JOIN edu_memberships AS m
         ON m.organization_id = s.organization_id AND m.id = s.membership_id
       JOIN edu_organizations AS o
         ON o.id = m.organization_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND a.status = 'active'
        AND m.status = 'active'
        AND o.status = 'active'
        AND m.identity_source = 'school_managed'
        AND m.identity_verified_at IS NOT NULL
      LIMIT 1`,
    [tokenHash(token)],
  );
  return result.rows[0] ?? null;
}

async function authenticateToken(token: string, url?: string): Promise<OwnerAuthMethodResult> {
  const row = await resolveSession(token);
  if (!row) return { status: 'invalid', reason: 'managed session is invalid, expired or revoked' };

  if (row.must_change_password) {
    let pathname = '';
    try {
      pathname = url ? new URL(url).pathname : '';
    } catch {
      return { status: 'invalid', reason: 'invalid request URL during credential rotation' };
    }
    const allowed = new Set([
      '/api/edu/auth/me',
      '/api/edu/auth/change-password',
      '/api/edu/auth/logout',
    ]);
    if (!allowed.has(pathname)) {
      return { status: 'invalid', reason: 'initial password change is required' };
    }
  }

  const principal: OwnerPrincipal = {
    ownerId: row.upstream_user_id,
    kind: 'user',
    roles: new Set<string>(),
    assurance: 'verified',
    channel: 'edu-managed-session',
  };
  return { status: 'authenticated', principal };
}

export const eduManagedAuthMethod: OwnerAuthMethod = {
  name: 'eduManagedSession',
  acceptsAnonymousClaim: false,
  async authenticate(req: OwnerAuthRequest): Promise<OwnerAuthMethodResult> {
    const token = readCookie(req.headers, EDU_SESSION_COOKIE);
    if (!token) return { status: 'not-applicable' };
    return authenticateToken(token, req.url);
  },
  async authenticateFromContext(): Promise<OwnerAuthMethodResult> {
    const { cookies } = await import('next/headers');
    const token = (await cookies()).get(EDU_SESSION_COOKIE)?.value;
    if (!token) return { status: 'not-applicable' };
    // Server Actions do not carry a route URL. Fail closed for accounts that
    // still owe their first-login password change.
    const result = await authenticateToken(token);
    if (result.status === 'authenticated') {
      const row = await resolveSession(token);
      if (row?.must_change_password) {
        return { status: 'invalid', reason: 'initial password change is required' };
      }
    }
    return result;
  },
  describeStoredOwner(ownerId: string) {
    return ownerId.startsWith('edu-managed:')
      ? { kind: 'user' as const, roles: new Set<string>() }
      : undefined;
  },
};
