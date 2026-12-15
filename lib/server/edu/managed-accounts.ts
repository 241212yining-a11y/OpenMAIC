import 'server-only';

import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { Pool } from 'pg';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const PASSWORD_BYTES = 64;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

declare global {
  // eslint-disable-next-line no-var
  var __openmaicEduPool: Pool | undefined;
}

export function getEduPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({
    connectionString,
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}

function passwordPepper(): string {
  const pepper = process.env.EDU_AUTH_PEPPER?.trim();
  if (!pepper || pepper.length < 32) {
    throw new Error('EDU_AUTH_PEPPER must be configured with at least 32 characters');
  }
  return pepper;
}

async function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(
      password + passwordPepper(),
      salt,
      PASSWORD_BYTES,
      SCRYPT_OPTIONS,
      (error, key) => {
      if (error) reject(error);
        else resolve(key as Buffer);
      },
    );
  });
}

export async function hashManagedPassword(
  password: string,
): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16);
  const hash = await derivePassword(password, salt);
  return { salt: salt.toString('base64url'), hash: hash.toString('base64url') };
}

export async function verifyManagedPassword(
  password: string,
  saltText: string,
  hashText: string,
): Promise<boolean> {
  try {
    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(hashText, 'base64url');
    if (salt.length !== 16 || expected.length !== PASSWORD_BYTES) return false;
    const actual = await derivePassword(password, salt);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateTemporaryPassword(): string {
  return randomBytes(18).toString('base64url');
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function sessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return (
    `openmaic_edu_session=${token}; Path=/; HttpOnly; SameSite=Lax; ` +
    `Max-Age=${SESSION_TTL_SECONDS}${secure}`
  );
}

export function clearSessionCookie(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `openmaic_edu_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function sessionExpiry(): Date {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
}

export function sameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function validatePasswordPolicy(password: string, username?: string): string | null {
  if (password.length < 12 || password.length > 128) {
    return '密码长度必须为 12 至 128 个字符';
  }
  if (username && password.toLowerCase().includes(username.toLowerCase())) {
    return '密码不能包含用户名';
  }
  return null;
}

export type SchoolAdminMembership = {
  id: string;
  organization_id: string;
};

export async function resolveSchoolAdmin(
  principal: OwnerPrincipal,
): Promise<SchoolAdminMembership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getEduPool().query<SchoolAdminMembership>(
    `SELECT m.id, m.organization_id
       FROM edu_memberships AS m
       JOIN edu_organizations AS o
         ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.role = 'school_admin'
        AND m.status = 'active'
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function writeAccountAudit(args: {
  organizationId: string;
  actorMembershipId: string | null;
  targetMembershipId: string | null;
  eventType:
    | 'account.created'
    | 'password.reset'
    | 'password.changed'
    | 'account.disabled'
    | 'account.enabled'
    | 'sessions.revoked';
  outcome: 'success' | 'failure';
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<void> {
  await getEduPool().query(
    `INSERT INTO edu_account_audit_events
       (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      args.organizationId,
      args.actorMembershipId,
      args.targetMembershipId,
      args.eventType,
      args.outcome,
      JSON.stringify(args.metadata ?? {}),
    ],
  );
}

export function newOpaqueId(): string {
  return randomUUID();
}
