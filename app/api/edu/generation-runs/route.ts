import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { startGenerationRun, startRefusal } from '@/lib/server/generation/run/start';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { runSnapshot } from '@/lib/server/generation/run/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global {
  // eslint-disable-next-line no-var
  var __openmaicEduPool: Pool | undefined;
}

function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  return globalThis.__openmaicEduPool;
}

const sectionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  durationMinutes: z.number().int().min(1).max(240),
  teacherActions: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
  studentActivities: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
  assessment: z.string().trim().min(1).max(1000),
});

const requestSchema = z.object({
  subject: z.string().trim().min(1).max(80),
  grade: z.string().trim().min(1).max(80),
  topic: z.string().trim().min(1).max(240),
  durationMinutes: z.number().int().min(5).max(240),
  studentInteraction: z.string().trim().max(2000).default(''),
  teachingConstraints: z.string().trim().max(3000).default(''),
  courseTitle: z.string().trim().min(1).max(160),
  learningObjectives: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
  sections: z.array(sectionSchema).min(1).max(16),
});

type EduMembership = { organization_id: string; role: 'school_admin' | 'teacher' };

async function hasTeacherMembership(principal: OwnerPrincipal): Promise<boolean> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return false;
  const result = await getPool().query<EduMembership>(
    `SELECT m.organization_id, m.role
       FROM edu_memberships AS m
       JOIN edu_organizations AS o
         ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.status = 'active'
        AND m.role IN ('teacher', 'school_admin')
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1;
}

function buildRequirement(input: z.infer<typeof requestSchema>) {
  const objectives = input.learningObjectives.map((item, i) => `${i + 1}. ${item}`).join('\n');
  const sections = input.sections.map((section, i) =>
    [
      `环节${i + 1}：${section.title}（${section.durationMinutes}分钟）`,
      `教师活动：${section.teacherActions.join('；')}`,
      `学生活动：${section.studentActivities.join('；')}`,
      `学习评价：${section.assessment}`,
    ].join('\n'),
  ).join('\n\n');
  return [
    '请依据以下已经由学校教师审核的教学设计，生成可在 OpenMAIC 原生课堂中使用的课程。',
    '必须忠实保留教师确定的教学目标、环节顺序、师生活动和评价意图；不得擅自删改或替换教学目标。',
    '教师是教学主体，AI 仅辅助生成教学素材。每个环节应突出教师讲解、示范、引导、巡视和反馈，同时安排学生主动参与。',
    '课程内容应适合中国基础教育课堂，避免要求学生注册第三方 AI 服务或输入个人敏感信息。',
    `学科：${input.subject}`,
    `年级：${input.grade}`,
    `主题：${input.topic}`,
    `教师指定的学生互动要求：${input.studentInteraction || '按各教学环节中的学生活动安排互动'}`,
    `教师补充要求与内容边界：${input.teachingConstraints || '以教师审核后的教学设计为准'}`,
    `课程标题：${input.courseTitle}`,
    `教师教学目标：\n${objectives}`,
    `教师审核后的教学环节：\n${sections}`,
    '请把每个教学环节转化为清晰、准确、适合课堂展示和师生互动的页面；知识事实需审慎，不确定处应提示教师核验。',
  ].join('\n\n');
}

export async function POST(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: responseHeaders });
    const body = await readJsonBody(request, MAX_START_BODY_BYTES);
    if (!body.ok) {
      return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    }
    const parsed = requestSchema.safeParse(body.value);
    if (!parsed.success) {
      return json({ error: { code: 'INVALID_INPUT', message: '课程设计数据不完整，请检查教师审核后的课程内容' } }, 400);
    }
    const plannedMinutes = parsed.data.sections.reduce((sum, section) => sum + section.durationMinutes, 0);
    if (plannedMinutes !== parsed.data.durationMinutes) {
      return json({ error: { code: 'INVALID_DURATION', message: '教学环节时长总和必须与教师设定的课时长度一致' } }, 400);
    }

    try {
      if (!(await hasTeacherMembership(principal))) {
        return json({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: '当前账号尚未绑定唯一且有效的学校教师身份' } }, 403);
      }
    } catch (error) {
      console.error('[edu] native generation membership lookup failed', error);
      return json({ error: { code: 'EDU_IDENTITY_NOT_READY', message: '学校身份服务或数据库尚未配置，请联系管理员' } }, 503);
    }

    const requirement = buildRequirement(parsed.data);
    if (requirement.length > 20_000) {
      return json({ error: { code: 'INVALID_INPUT', message: '教师审核后的课程设计内容过长，请精简部分活动描述' } }, 400);
    }

    try {
      const run = await startGenerationRun(principal.ownerId, {
        requirement,
        materialIds: [],
        interactive: true,
        taskEngine: false,
        agents: { mode: 'auto' },
        outlineReview: 'wait',
      }, {
        principal,
        request,
        origin: 'generation-runs',
      });
      return withOwnerResponseHeaders(apiSuccess({ run: runSnapshot(run) }, 202), responseHeaders);
    } catch (error) {
      const refusal = startRefusal(error);
      if (refusal) {
        return ownerApiError(refusal.code, refusal.status, refusal.message, responseHeaders);
      }
      console.error('[edu] native course generation start failed', error);
      return ownerApiError('INTERNAL_ERROR', 500, '无法启动 OpenMAIC 原生课程生成，请检查学校模型配置', responseHeaders);
    }
  });
}
