import Link from 'next/link';
import { TeacherCourseWorkbench } from '@/components/edu/TeacherCourseWorkbench';
import { SchoolCourseLibrary } from '@/components/edu/SchoolCourseLibrary';
import { ClassManagement } from '@/components/edu/ClassManagement';
import { TeacherQuizReviewCenter } from '@/components/edu/TeacherQuizReviewCenter';
import { ClassLearningAnalytics } from '@/components/edu/ClassLearningAnalytics';
import { ClassKnowledgeGraphAnalytics } from '@/components/edu/ClassKnowledgeGraphAnalytics';
import { TeacherPaperAnalysisJobs } from '@/components/edu/TeacherPaperAnalysisJobs';
import { TeacherAssessmentTaxonomy } from '@/components/edu/TeacherAssessmentTaxonomy';

export const dynamic = 'force-dynamic';

export default function TeacherWorkbenchPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/70 bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <p className="text-sm font-semibold tracking-wide text-primary">OpenMAIC Edu</p>
            <h1 className="mt-1 text-xl font-semibold">教师 AI 课程工作台</h1>
          </div>
          <Link
            href="/workspace"
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium transition hover:bg-muted"
          >
            打开 OpenMAIC 原生工作台
          </Link>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="mb-8 max-w-3xl">
          <p className="text-sm font-medium text-primary">教师主导 · AI 辅助 · 学生参与</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight">让 AI 成为备课助手，而不是课堂的主导者</h2>
          <p className="mt-3 leading-7 text-muted-foreground">
            教师确定教学目标、内容边界和课堂组织方式；AI 根据教师要求生成可编辑的教学设计草稿。
            教师审核、修改并决定是否进入 OpenMAIC 课堂。
          </p>
        </div>
        <TeacherCourseWorkbench />
        <SchoolCourseLibrary />
        <ClassManagement />
        <TeacherQuizReviewCenter />
        <TeacherAssessmentTaxonomy />
        <TeacherPaperAnalysisJobs />
        <ClassLearningAnalytics />
        <ClassKnowledgeGraphAnalytics />
      </div>
    </main>
  );
}
