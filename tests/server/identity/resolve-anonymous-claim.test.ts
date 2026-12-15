import { afterEach, describe, expect, it } from 'vitest';

import {
  configureOwnerAuthentication,
  resetOwnerAuthenticationForTests,
} from '@/lib/server/identity/registry';
import { resolveRequestOwner } from '@/lib/server/identity/resolve';
import type { OwnerAuthMethod, OwnerPrincipal } from '@/lib/server/identity/types';

afterEach(() => {
  resetOwnerAuthenticationForTests();
});

describe('owner auth anonymous claim policy', () => {
  it('does not attach a previous browser anonymous owner to a school-managed account', async () => {
    const principal: OwnerPrincipal = {
      ownerId: 'edu-managed:school:account',
      kind: 'user',
      roles: new Set<string>(),
      assurance: 'verified',
    };
    const method: OwnerAuthMethod = {
      name: 'managedSchoolTest',
      acceptsAnonymousClaim: false,
      async authenticate() {
        return { status: 'authenticated', principal };
      },
    };
    configureOwnerAuthentication({ methods: [method], anonymousFallback: true });

    const request = new Request('https://edu.example/api/edu/auth/me', {
      headers: { cookie: 'anonymous_id=123e4567-e89b-42d3-a456-426614174000' },
    });
    const result = await resolveRequestOwner(request);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.principal.ownerId).toBe(principal.ownerId);
      expect(result.principal.pendingClaim).toBeUndefined();
    }
  });

  it('keeps the existing anonymous claim behavior for methods that do not opt out', async () => {
    const principal: OwnerPrincipal = {
      ownerId: 'verified-user-1',
      kind: 'user',
      roles: new Set<string>(),
      assurance: 'verified',
    };
    const method: OwnerAuthMethod = {
      name: 'claimableAccountTest',
      async authenticate() {
        return { status: 'authenticated', principal };
      },
    };
    configureOwnerAuthentication({ methods: [method], anonymousFallback: true });

    const request = new Request('https://edu.example/api/test', {
      headers: { cookie: 'anonymous_id=123e4567-e89b-42d3-a456-426614174000' },
    });
    const result = await resolveRequestOwner(request);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.principal.pendingClaim?.fromOwnerId).toBe(
        'anon:123e4567-e89b-42d3-a456-426614174000',
      );
    }
  });
});
