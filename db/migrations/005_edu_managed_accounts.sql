-- School-managed username/password accounts, sessions and secret-free audit trail.
-- Password hashes live here; plaintext passwords and reset tokens never do.
-- Apply after migrations 001-004.

ALTER TABLE edu_memberships
  DROP CONSTRAINT IF EXISTS edu_memberships_identity_source_check;

ALTER TABLE edu_memberships
  ADD CONSTRAINT edu_memberships_identity_source_check
  CHECK (identity_source IN ('unverified', 'school_sso', 'school_sis', 'school_managed'));

CREATE TABLE IF NOT EXISTS edu_auth_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  username TEXT NOT NULL,
  username_normalized TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_hash_version TEXT NOT NULL DEFAULT 'scrypt-v1'
    CHECK (password_hash_version = 'scrypt-v1'),
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled', 'locked')),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0
    CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ,
  password_changed_at TIMESTAMPTZ,
  created_by_membership_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, username_normalized),
  UNIQUE (organization_id, membership_id),
  FOREIGN KEY (organization_id, membership_id)
    REFERENCES edu_memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES edu_memberships(organization_id, id)
);

ALTER TABLE edu_auth_accounts
  ADD CONSTRAINT edu_auth_accounts_username_format_check
  CHECK (username_normalized ~ '^[a-z0-9._-]{3,64}

CREATE TABLE IF NOT EXISTS edu_auth_sessions (
  token_hash TEXT PRIMARY KEY,
  organization_id UUID NOT NULL,
  account_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, account_id)
    REFERENCES edu_auth_accounts(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, membership_id)
    REFERENCES edu_memberships(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS edu_auth_sessions_account_idx
  ON edu_auth_sessions (organization_id, account_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS edu_account_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  actor_membership_id UUID,
  target_membership_id UUID,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'account.created',
    'password.reset',
    'password.changed',
    'account.disabled',
    'account.enabled',
    'sessions.revoked'
  )),
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, actor_membership_id)
    REFERENCES edu_memberships(organization_id, id),
  FOREIGN KEY (organization_id, target_membership_id)
    REFERENCES edu_memberships(organization_id, id),
  CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS edu_account_audit_tenant_time_idx
  ON edu_account_audit_events (organization_id, created_at DESC);

-- School-managed accounts use an immutable internal subject, never a username
-- or a client-supplied student ID, as the owner identity.
COMMENT ON TABLE edu_auth_accounts IS
  'School-managed login credentials. Passwords are scrypt hashes only; provider/session secrets are never stored in plaintext.';
COMMENT ON TABLE edu_auth_sessions IS
  'Opaque session token hashes only. Revocation and expiry are checked on every authenticated request.';
COMMENT ON TABLE edu_account_audit_events IS
  'Secret-free audit trail. Never place passwords, hashes, session tokens or reset secrets in metadata.';
);

CREATE UNIQUE INDEX IF NOT EXISTS edu_memberships_managed_identity_uidx
  ON edu_memberships (organization_id, identity_issuer, identity_subject)
  WHERE identity_source = 'school_managed';

CREATE INDEX IF NOT EXISTS edu_auth_accounts_login_idx
  ON edu_auth_accounts (username_normalized, status);

CREATE TABLE IF NOT EXISTS edu_auth_sessions (
  token_hash TEXT PRIMARY KEY,
  organization_id UUID NOT NULL,
  account_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, account_id)
    REFERENCES edu_auth_accounts(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, membership_id)
    REFERENCES edu_memberships(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS edu_auth_sessions_account_idx
  ON edu_auth_sessions (organization_id, account_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS edu_account_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  actor_membership_id UUID,
  target_membership_id UUID,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'account.created',
    'password.reset',
    'password.changed',
    'account.disabled',
    'account.enabled',
    'sessions.revoked'
  )),
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, actor_membership_id)
    REFERENCES edu_memberships(organization_id, id),
  FOREIGN KEY (organization_id, target_membership_id)
    REFERENCES edu_memberships(organization_id, id),
  CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS edu_account_audit_tenant_time_idx
  ON edu_account_audit_events (organization_id, created_at DESC);

-- School-managed accounts use an immutable internal subject, never a username
-- or a client-supplied student ID, as the owner identity.
COMMENT ON TABLE edu_auth_accounts IS
  'School-managed login credentials. Passwords are scrypt hashes only; provider/session secrets are never stored in plaintext.';
COMMENT ON TABLE edu_auth_sessions IS
  'Opaque session token hashes only. Revocation and expiry are checked on every authenticated request.';
COMMENT ON TABLE edu_account_audit_events IS
  'Secret-free audit trail. Never place passwords, hashes, session tokens or reset secrets in metadata.';
