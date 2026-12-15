'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

type Account = {
  membershipId: string;
  displayName: string | null;
  role: 'school_admin' | 'teacher' | 'student';
  status: 'active' | 'disabled';
  username: string | null;
  mustChangePassword: boolean | null;
  accountStatus: 'active' | 'disabled' | 'locked' | null;
  createdAt: string;
};

type SecretNotice = {
  username: string;
  password: string;
  description: string;
};

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const error = (payload as { error?: unknown }).error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return fallback;
}

export function ManagedAccountAdmin() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'teacher' | 'student'>('student');
  const [secret, setSecret] = useState<SecretNotice | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/edu/admin/accounts', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(errorMessage(payload, '读取账号失败'));
      setAccounts(payload.accounts as Account[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取账号失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSecret(null);
    setCopied(false);
    try {
      const response = await fetch('/api/edu/admin/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, displayName, role }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(errorMessage(payload, '创建账号失败'));
      setSecret({
        username: payload.account.username,
        password: payload.temporaryPassword,
        description: '账号创建成功。临时密码只显示本次，请通过学校认可的安全渠道交付给用户。',
      });
      setUsername('');
      setDisplayName('');
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建账号失败');
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(account: Account) {
    const accountLabel = account.displayName || account.username;
    if (
      !window.confirm(
        `确定重置“${accountLabel}”的密码吗？现有登录会话将全部失效。`,
      )
    ) {
      return;
    }
    setBusyId(account.membershipId);
    setError('');
    setSecret(null);
    setCopied(false);
    try {
      const response = await fetch(
        `/api/edu/admin/accounts/${encodeURIComponent(account.membershipId)}/reset-password`,
        { method: 'POST' },
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(errorMessage(payload, '重置密码失败'));
      setSecret({
        username: payload.username,
        password: payload.temporaryPassword,
        description: '密码已重置，原有会话已撤销。请将临时密码安全交付给用户，首次登录必须修改。',
      });
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '重置密码失败');
    } finally {
      setBusyId(null);
    }
  }

  async function setAccountStatus(account: Account, status: 'active' | 'disabled') {
    const message =
      status === 'disabled'
        ? '停用后该账号无法登录，现有会话和班级成员关系将被撤销。确定继续吗？'
        : '重新启用账号不会恢复原有班级成员关系，需要管理员重新分配班级。确定继续吗？';
    if (!window.confirm(message)) return;
    setBusyId(account.membershipId);
    setError('');
    try {
      const response = await fetch(
        `/api/edu/admin/accounts/${encodeURIComponent(account.membershipId)}/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(errorMessage(payload, '更新账号状态失败'));
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '更新账号状态失败');
    } finally {
      setBusyId(null);
    }
  }

  async function copyTemporaryPassword() {
    if (!secret) return;
    await navigator.clipboard.writeText(
      `用户名：${secret.username}\n初始密码：${secret.password}`,
    );
    setCopied(true);
  }

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"
      >
        <div>
          <p className="text-sm font-medium text-primary">学校账号中心</p>
          <h2 className="mt-1 text-xl font-semibold">教师与学生账号管理</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            由学校管理员统一创建、停用和重置本校账号，不开放自主注册。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60"
        >
          {loading ? '正在刷新…' : '刷新账号'}
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {secret ? (
        <div
          className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4"
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">临时密码（仅本次显示）</p>
            <button
              type="button"
              onClick={() => void copyTemporaryPassword()}
              className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-background"
            >
              {copied ? '已复制' : '复制账号和密码'}
            </button>
          </div>
          <p className="mt-2 text-sm">{secret.description}</p>
          <p className="mt-3 text-sm">
            用户名：<span className="font-mono font-semibold">{secret.username}</span>
          </p>
          <p className="mt-1 break-all text-sm">
            临时密码：<span className="font-mono font-semibold">{secret.password}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              setSecret(null);
              setCopied(false);
            }}
            className="mt-3 text-xs text-muted-foreground underline"
          >
            我已安全保存，关闭显示
          </button>
        </div>
      ) : null}

      <form
        onSubmit={createAccount}
        className="mt-5 grid gap-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-4"
      >
        <label className="text-sm">
          用户名
          <input
            required
            minLength={3}
            maxLength={64}
            pattern="[A-Za-z0-9._-]+"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="例如 teacher001"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"
          />
        </label>
        <label className="text-sm">
          姓名/显示名称
          <input
            required
            maxLength={100}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="请输入姓名或显示名称"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"
          />
        </label>
        <label className="text-sm">
          账号类型
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as 'teacher' | 'student')}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"
          >
            <option value="student">学生</option>
            <option value="teacher">教师</option>
          </select>
        </label>
        <div className="flex items-end">
          <button
            disabled={busy}
            className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? '处理中…' : '创建账号'}
          </button>
        </div>
      </form>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        系统生成随机初始密码，创建后仅显示一次。用户首次登录必须修改为新密码；密码不会在账号列表中显示。
      </p>

      <div className="mt-5 overflow-x-auto">
        {loading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">正在读取账号…</p>
        ) : (
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-3">姓名</th>
                <th className="px-3 py-3">用户名</th>
                <th className="px-3 py-3">类型</th>
                <th className="px-3 py-3">状态</th>
                <th className="px-3 py-3">首次改密</th>
                <th className="px-3 py-3">管理操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {accounts.map((account) => {
                const isBusy = busyId === account.membershipId;
                const hasLogin = Boolean(account.username);
                return (
                  <tr key={account.membershipId}>
                    <td className="px-3 py-3">{account.displayName || '未设置'}</td>
                    <td className="px-3 py-3 font-mono">
                      {account.username || '未绑定登录账号'}
                    </td>
                    <td className="px-3 py-3">
                      {account.role === 'school_admin'
                        ? '学校管理员'
                        : account.role === 'teacher'
                          ? '教师'
                          : '学生'}
                    </td>
                    <td className="px-3 py-3">
                      {account.status !== 'active' || account.accountStatus === 'disabled'
                        ? '已停用'
                        : account.accountStatus === 'locked'
                          ? '已锁定'
                          : '正常'}
                    </td>
                    <td className="px-3 py-3">
                      {account.mustChangePassword ? '待修改' : hasLogin ? '已完成' : '—'}
                    </td>
                    <td className="px-3 py-3">
                      {hasLogin ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void resetPassword(account)}
                            className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-60"
                          >
                            重置密码
                          </button>
                          {account.status === 'active' && account.accountStatus !== 'disabled' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void setAccountStatus(account, 'disabled')}
                              className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-60"
                            >
                              停用
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void setAccountStatus(account, 'active')}
                              className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-60"
                            >
                              启用
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">未配置登录凭证</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                    暂无账号，请先创建教师或学生账号。
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
