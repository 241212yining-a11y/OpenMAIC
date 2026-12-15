'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';

export default function EduLoginPage() {
  const [schoolCode, setSchoolCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/edu/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schoolCode, username, password }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload?.error?.message || payload?.error || '登录失败，请检查学校代码、用户名和密码。',
        );
      }
      if (payload.mustChangePassword) {
        window.location.assign('/edu/change-password');
        return;
      }
      const meResponse = await fetch('/api/edu/auth/me', { cache: 'no-store' });
      const me = await meResponse.json();
      if (!meResponse.ok) throw new Error(me?.error?.message || '登录状态验证失败。');
      const role = me.account?.role;
      const destination =
        role === 'school_admin'
          ? '/edu/admin/accounts'
          : role === 'teacher'
            ? '/edu/teacher'
            : '/edu/student';
      window.location.assign(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '登录失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-sm">
        <p className="text-sm font-medium text-primary">OpenMAIC Edu</p>
        <h1 className="mt-2 text-2xl font-semibold">学校账号登录</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">账号由学校管理员统一开设。平台不提供学生自主注册。</p>
        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block text-sm">学校代码
            <input
              required
              maxLength={80}
              value={schoolCode}
              onChange={(event) => setSchoolCode(event.target.value)}
              autoComplete="organization"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <label className="block text-sm">用户名
            <input
              required
              minLength={3}
              maxLength={64}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <label className="block text-sm">密码
            <input
              required
              type="password"
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <button
            disabled={busy}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? '正在登录…' : '登录'}
          </button>
        </form>
      </section>
    </main>
  );
}
