'use client';

import { useEffect, useState } from 'react';

export default function EduStudentHomePage() {
  const [name, setName] = useState('');
  const [school, setSchool] = useState('');
  const [message, setMessage] = useState('正在验证学校账号…');

  useEffect(() => {
    let active = true;
    void fetch('/api/edu/auth/me', { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error?.message || '请先使用学校账号登录。');
        if (!active) return;
        setName(payload.account?.displayName || '');
        setSchool(payload.account?.schoolName || '');
        setMessage('学生课堂访问尚未开放。学校课程的私有访问与课堂授权完成安全验收后，才会开放学习入口。');
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : '账号验证失败。');
      });
    return () => { active = false; };
  }, []);

  async function logout() {
    await fetch('/api/edu/auth/logout', { method: 'POST' });
    window.location.assign('/edu/login');
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-6 py-12">
      <p className="text-sm font-medium text-primary">OpenMAIC Edu</p>
      <h1 className="mt-2 text-2xl font-semibold">学生空间</h1>
      <p className="mt-3 text-sm text-muted-foreground">{name}{school ? ` · ${school}` : ''}</p>
      <div className="mt-8 rounded-xl border border-border bg-card p-5">
        <p className="text-sm leading-6">{message}</p>
      </div>
      <button
        type="button"
        onClick={() => void logout()}
        className="mt-6 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted"
      >
        退出登录
      </button>
    </main>
  );
}
