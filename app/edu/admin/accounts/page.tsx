import Link from 'next/link';
import { ManagedAccountAdmin } from '@/components/edu/ManagedAccountAdmin';

export default function ManagedAccountsPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-6 py-10">
      <div className="mb-6">
        <p className="text-sm font-medium text-primary">OpenMAIC Edu</p>
        <h1 className="mt-1 text-2xl font-semibold">学校账号管理</h1>
        <p className="mt-2 text-sm text-muted-foreground">学校管理员统一管理本校教师和学生账号。账号权限由服务端会话和学校成员关系决定。</p>
        <Link href="/edu/admin/catalog" className="mt-3 inline-flex rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">教材版本与知识图谱目录管理</Link>
      </div>
      <ManagedAccountAdmin />
    </main>
  );
}
