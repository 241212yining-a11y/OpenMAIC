import { afterEach, describe, expect, it } from 'vitest';

import {
  generateSessionToken,
  generateTemporaryPassword,
  hashManagedPassword,
  hashSessionToken,
  normalizeUsername,
  sessionCookie,
  validatePasswordPolicy,
  verifyManagedPassword,
} from '@/lib/server/edu/managed-accounts';

const previousPepper = process.env.EDU_AUTH_PEPPER;

afterEach(() => {
  if (previousPepper === undefined) delete process.env.EDU_AUTH_PEPPER;
  else process.env.EDU_AUTH_PEPPER = previousPepper;
});

describe('school-managed account primitives', () => {
  it('hashes passwords with a per-password salt and verifies only the matching password', async () => {
    process.env.EDU_AUTH_PEPPER = 'test-only-pepper-with-more-than-32-characters';
    const credentials = await hashManagedPassword('a-strong-test-password');
    expect(credentials.salt).not.toBe(credentials.hash);
    await expect(
      verifyManagedPassword('a-strong-test-password', credentials.salt, credentials.hash),
    ).resolves.toBe(true);
    await expect(
      verifyManagedPassword('a-different-password', credentials.salt, credentials.hash),
    ).resolves.toBe(false);
  });

  it('refuses to hash when the server-only pepper is missing or too short', async () => {
    delete process.env.EDU_AUTH_PEPPER;
    await expect(hashManagedPassword('a-strong-test-password')).rejects.toThrow('EDU_AUTH_PEPPER');
    process.env.EDU_AUTH_PEPPER = 'too-short';
    await expect(hashManagedPassword('a-strong-test-password')).rejects.toThrow('EDU_AUTH_PEPPER');
  });

  it('generates high-entropy temporary passwords and opaque session tokens', () => {
    const firstPassword = generateTemporaryPassword();
    const secondPassword = generateTemporaryPassword();
    const token = generateSessionToken();
    expect(firstPassword).not.toBe(secondPassword);
    expect(firstPassword.length).toBeGreaterThanOrEqual(20);
    expect(token).toMatch(/^[A-Za-z0-9_-]{40,64}$/);
    expect(hashSessionToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSessionToken(token)).not.toBe(token);
  });

  it('normalizes usernames and enforces the first-login password policy', () => {
    expect(normalizeUsername('  Teacher.A  ')).toBe('teacher.a');
    expect(validatePasswordPolicy('short')).toContain('12');
    expect(validatePasswordPolicy('teacher001-strong-password', 'teacher001')).toContain('用户名');
    expect(validatePasswordPolicy('a-very-strong-independent-password')).toBeNull();
  });

  it('marks the session cookie HttpOnly and SameSite=Lax', () => {
    const cookie = sessionCookie(generateSessionToken());
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
  });
});
