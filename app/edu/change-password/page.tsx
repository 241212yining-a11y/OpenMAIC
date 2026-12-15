'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';

export default function EduChangePasswordPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/edu/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || payload?.error || '修改密码失败。');
      const meResponse = await fetch('/api/edu/auth/me', { cache: 'no-store' });
      const me = await meResponse.json();
      const role = me.account?.role;
      const destination =
        role === 'school_admin'
          ? '/edu/admin/accounts'
          : role === 'teacher'
            ? '/edu/teacher'
            : '/edu/student';
      window.location.assign(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '修改密码失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-sm">
        <p className="text-sm font-medium text-primary">OpenMAIC Edu</p>
        <h1 className="mt-2 text-2xl font-semibold">首次登录，请修改密码</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          为保护账号安全，临时密码不能用于继续访问平台。新密码至少 12 个字符，且不能包含用户名。
        </p>
        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block text-sm">当前临时密码
            <input
              required
              type="password"
              maxLength={128}
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <label className="block text-sm">新密码
            <input
              required
              type="password"
              minLength={12}
              maxLength={128}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <label className="block text-sm">再次输入新密码
            <input
              required
              type="password"
              minLength={12}
              maxLength={128}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5"
            />
          </label>
          <button
            disabled={busy}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? '正在保存…' : '确认修改并进入平台'}
          </button>
        </form>
      </section>
    </main>
  );
}
