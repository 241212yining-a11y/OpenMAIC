import { randomBytes, randomUUID, scrypt as scryptCallback } from 'node:crypto';
import { Pool } from 'pg';

const required = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};

async function main() {
  const databaseUrl = required('DATABASE_URL');
  const pepper = required('EDU_AUTH_PEPPER');
  if (pepper.length < 32) throw new Error('EDU_AUTH_PEPPER must contain at least 32 characters');
  const schoolCode = required('EDU_BOOTSTRAP_SCHOOL_CODE');
  const username = required('EDU_BOOTSTRAP_ADMIN_USERNAME');
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    throw new Error(
      'EDU_BOOTSTRAP_ADMIN_USERNAME must be 3-64 letters, numbers, dots, underscores or hyphens',
    );
  }
  const displayName = required('EDU_BOOTSTRAP_ADMIN_NAME');
  const temporaryPassword = randomBytes(18).toString('base64url');
  const salt = randomBytes(16);
  const derived = await new Promise<Buffer>((resolve, reject) => {
    scryptCallback(temporaryPassword + pepper, salt, 64, {
      N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024,
    }, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
  const membershipId = randomUUID();
  const accountId = randomUUID();
  const normalized = username.toLowerCase();
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });

  try {
    const school = await pool.query<{ id: string }>(
      `SELECT id FROM edu_organizations WHERE code = $1 AND status = 'active'`,
      [schoolCode],
    );
    if (school.rows.length !== 1) {
      throw new Error('The active school code was not found or is ambiguous');
    }
    const orgId = school.rows[0].id;
    const upstreamUserId = `edu-managed:${orgId}:${accountId}`;
    const issuer = `urn:openmaic-edu:managed:${orgId}`;
    const existing = await pool.query(
      `SELECT 1 FROM edu_memberships
        WHERE organization_id = $1 AND role = 'school_admin' AND status = 'active'
        LIMIT 1`,
      [orgId],
    );
    if (existing.rows.length) {
      throw new Error('This school already has an active administrator; bootstrap is one-time only');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO edu_memberships
           (id, organization_id, upstream_user_id, display_name, role, status,
            identity_source, identity_issuer, identity_subject, identity_verified_at, identity_synced_at)
         VALUES ($1, $2, $3, $4, 'school_admin', 'active',
                 'school_managed', $5, $6, now(), now())`,
        [membershipId, orgId, upstreamUserId, displayName, issuer, accountId],
      );
      await client.query(
        `INSERT INTO edu_auth_accounts
           (id, organization_id, membership_id, username, username_normalized,
            password_salt, password_hash, must_change_password, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, 'active')`,
        [
          accountId,
          orgId,
          membershipId,
          username,
          normalized,
          salt.toString('base64url'),
          derived.toString('base64url'),
        ],
      );
      await client.query(
        `INSERT INTO edu_account_audit_events
           (organization_id, actor_membership_id, target_membership_id, event_type, outcome, metadata)
         VALUES ($1, NULL, $2, 'account.created', 'success', $3::jsonb)`,
        [orgId, membershipId, JSON.stringify({ username, role: 'school_admin', bootstrap: true })],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    // This is the only time the generated bootstrap password is printed.
    process.stdout.write(
      [
        'School administrator created.',
        `School code: ${schoolCode}`,
        `Username: ${username}`,
        `Temporary password: ${temporaryPassword}`,
        'Change this password immediately after first login.',
        '',
      ].join('\n'),
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Edu administrator bootstrap failed: ${message}\n`);
  process.exitCode = 1;
});
