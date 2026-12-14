import 'server-only';

import OpenAI from 'openai';
import { Pool } from 'pg';
import { z } from 'zod';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const outlineSchema = z.object({
  courseTitle: z.string().min(1).max(160),
  learningObjectives: z.array(z.string().min(1).max(500)).min(1).max(12),
  sections: z.array(z.object({
    title: z.string().min(1).max(120),
    durationMinutes: z.number().int().min(1).max(240),
    teacherActions: z.array(z.string().min(1).max(500)).min(1).max(12),
    studentActivities: z.array(z.string().min(1).max(500)).min(1).max(12),
    assessment: z.string().min(1).max(1000),
  })).min(1).max(16),
  teacherReviewNotes: z.array(z.string().min(1).max(500)).max(12),
});

const inputSchema = z.object({
  subject: z.string().trim().min(1).max(80),
  grade: z.string().trim().min(1).max(80),
  topic: z.string().trim().min(1).max(240),
  durationMinutes: z.number().int().min(5).max(240),
  learningObjectives: z.string().trim().min(5).max(4000),
  studentInteraction: z.string().trim().max(2000).default(''),
  teachingConstraints: z.string().trim().max(3000).default(''),
});

type EduMembership = {
  organization_id: string;
  role: 'school_admin' | 'teacher' | 'student';
  display_name: string | null;
};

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

async function findTeacherMembership(principal: OwnerPrincipal): Promise<EduMembership | null> {
  // An anonymous, shared or legacy-unverified owner is not a school teacher.
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<EduMembership>(
    `SELECT m.organization_id, m.role, m.display_name
       FROM edu_memberships AS m
       JOIN edu_organizations AS o
         ON o.id = m.organization_id
        AND o.status = 'active'
      WHERE m.upstream_user_id = $1
        AND m.status = 'active'
        AND m.role IN ('teacher', 'school_admin')
      ORDER BY m.created_at ASC
      LIMIT 2`,
    [principal.ownerId],
  );
  // Do not guess which school a multi-school teacher intends to use.
  return result.rows.length === 1 ? result.rows[0] : null;
}

function buildPrompt(input: z.infer<typeof inputSchema>) {
  return `你是中国基础教育教师的备课助手。教师是教学主体，AI 只提供可编辑的设计建议。
严格遵守以下要求：
1. 以教师提供的教学目标、教学内容边界和教学要求为准，不擅自改变课程目标。
2. 体现教师讲授、示范、引导、巡视、反馈和评价等主导作用。
3. 安排学生主动思考、探究、表达、合作和实践，避免整堂课变成 AI 对学生单向输出。
4. 设计应符合中国基础教育课程教学导向，注重素养发展、因材施教、过程性评价和适度数字化应用。
5. 不要求学生注册第三方 AI 服务；不采集或推断学生姓名、身份、家庭、健康等个人敏感信息。
6. 输出具体可执行的教学环节，所有环节时长之和应等于课时总时长。
7. 只输出 JSON，不要 Markdown 代码围栏或额外解释。

课程信息：
学科：${input.subject}
年级：${input.grade}
主题：${input.topic}
课时：${input.durationMinutes} 分钟
教师教学目标：${input.learningObjectives}
学生互动要求：${input.studentInteraction || '结合教学目标设计适度互动'}
教师要求与内容边界：${input.teachingConstraints || '以教师提供的教学目标为准'}

JSON 结构：
{
  "courseTitle": "课程标题",
  "learningObjectives": ["目标1", "目标2"],
  "sections": [
    {
      "title": "环节名称",
      "durationMinutes": 10,
      "teacherActions": ["教师具体行为"],
      "studentActivities": ["学生具体活动"],
      "assessment": "教师如何观察、反馈或评价学习情况"
    }
  ],
  "teacherReviewNotes": ["需要教师核验的教材、事实或教学适切性"]
}`;
}

export async function POST(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: responseHeaders });
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return json({ error: { code: 'INVALID_JSON', message: '请求内容不是有效 JSON' } }, 400);
    }
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) {
      return json({ error: { code: 'INVALID_INPUT', message: '请完整填写课程主题、教学目标和课时信息' } }, 400);
    }

    let membership: EduMembership | null;
    try {
      membership = await findTeacherMembership(principal);
    } catch (error) {
      console.error('[edu] teacher membership lookup failed', error);
      return json({ error: { code: 'EDU_IDENTITY_NOT_READY', message: '学校身份服务尚未配置，请联系学校管理员' } }, 503);
    }
    if (!membership) {
      return json({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: '当前账号尚未绑定唯一的学校教师身份，暂不能使用教师 AI 工作台' } }, 403);
    }

    const apiKey = process.env.EDU_LLM_API_KEY?.trim();
    const baseURL = process.env.EDU_LLM_BASE_URL?.trim();
    const model = process.env.EDU_LLM_MODEL?.trim();
    if (!apiKey || !baseURL || !model) {
      return json({ error: { code: 'EDU_MODEL_NOT_CONFIGURED', message: '学校尚未配置 AI 模型服务，请联系管理员' } }, 503);
    }

    try {
      const client = new OpenAI({ apiKey, baseURL, timeout: 60_000, maxRetries: 1 });
      const completion = await client.chat.completions.create({
        model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: '你是严谨、审慎的中国基础教育教师备课助手。不得编造教材版本、政策条文或事实。' },
          { role: 'user', content: buildPrompt(parsed.data) },
        ],
        response_format: { type: 'json_object' },
      });
      const content = completion.choices[0]?.message?.content;
      if (!content) throw new Error('Model returned empty content');
      const outlineResult = outlineSchema.safeParse(JSON.parse(content));
      if (!outlineResult.success) throw new Error('Model returned an invalid outline structure');
      const plannedMinutes = outlineResult.data.sections.reduce(
        (sum, section) => sum + section.durationMinutes,
        0,
      );
      if (plannedMinutes !== parsed.data.durationMinutes) {
        throw new Error('Model returned a lesson plan whose section durations do not match the requested class duration');
      }
      return json({
        outline: outlineResult.data,
        schoolRole: membership.role,
        teacherReviewRequired: true,
      });
    } catch (error) {
      console.error('[edu] outline generation failed', error);
      return json({ error: { code: 'EDU_MODEL_ERROR', message: 'AI 教学设计生成失败，请稍后重试' } }, 502);
    }
  });
}
