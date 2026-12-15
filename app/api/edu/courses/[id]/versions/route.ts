import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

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

const outlineSchema = z.object({
  courseTitle: z.string().trim().min(1).max(160),
  learningObjectives: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
  sections: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    durationMinutes: z.number().int().min(1).max(240),
    teacherActions: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
    studentActivities: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
    assessment: z.string().trim().min(1).max(1000),
  })).min(1).max(16),
});

async function membership(principal: OwnerPrincipal) {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<{ id: string; organization_id: string; role: 'teacher' | 'school_admin' }>(
    `SELECT m.id, m.organization_id, m.role
       FROM edu_memberships m
       JOIN edu_organizations o ON o.id = m.organization_id AND o.status = 'active'
      WHERE m.upstream_user_id = $1 AND m.status = 'active'
        AND m.role IN ('teacher', 'school_admin')
      ORDER BY m.created_at ASC LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    try {
      const school = await membership(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const course = await getPool().query(
        `SELECT id, title, subject, grade_label AS "grade", duration_minutes AS "durationMinutes",
                native_stage_id AS "stageId", status, created_at AS "createdAt", updated_at AS "updatedAt"
           FROM edu_courses WHERE organization_id = $1 AND id = $2`,
        [school.organization_id, id],
      );
      if (!course.rows[0]) return ownerNotFound(responseHeaders);
      const versions = await getPool().query(
        `SELECT id, version_number AS "versionNumber", outline,
                created_at AS "createdAt"
           FROM edu_course_versions
          WHERE organization_id = $1 AND course_id = $2
          ORDER BY version_number DESC LIMIT 100`,
        [school.organization_id, id],
      );
      return withOwnerResponseHeaders(apiSuccess({ course: course.rows[0], versions: versions.rows }), responseHeaders);
    } catch (error) {
      console.error('[edu] course versions read failed', error);
      return ownerApiError('EDU_COURSE_READ_FAILED', 503, '无法读取学校课程版本，请检查数据库配置', responseHeaders);
    }
  });
}

export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return withRequestOwner(request, async (principal, responseHeaders) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(responseHeaders);
    const body = await readJsonBody(request, MAX_COMMAND_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    const parsed = z.object({
      expectedLatestVersion: z.number().int().positive(),
      outline: outlineSchema,
    }).safeParse(body.value);
    if (!parsed.success) return ownerApiError('INVALID_INPUT', 400, '课程版本内容无效', responseHeaders);

    try {
      const school = await membership(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const course = await client.query(
          `SELECT native_stage_id, title, owner_membership_id FROM edu_courses
            WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [school.organization_id, id],
        );
        const row = course.rows[0] as { native_stage_id: string | null; title: string; owner_membership_id: string } | undefined;
        if (!row) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }
        if (school.role !== 'school_admin' && row.owner_membership_id !== school.id) {
          await client.query('ROLLBACK');
          return ownerApiError('COURSE_WRITE_FORBIDDEN', 403, '只有课程创建教师或学校管理员可以创建新版本', responseHeaders);
        }
        const latest = await client.query(
          `SELECT COALESCE(MAX(version_number), 0)::int AS version
             FROM edu_course_versions
            WHERE organization_id = $1 AND course_id = $2`,
          [school.organization_id, id],
        );
        const latestVersion = Number(latest.rows[0]?.version ?? 0);
        if (latestVersion !== parsed.data.expectedLatestVersion) {
          await client.query('ROLLBACK');
          return ownerApiError('VERSION_CONFLICT', 409, '课程已被其他操作更新，请刷新版本列表后再保存', responseHeaders);
        }
        if (!row.native_stage_id) {
          await client.query('ROLLBACK');
          return ownerApiError('NATIVE_CLASSROOM_MISSING', 409, '课程尚未关联 OpenMAIC 原生课堂', responseHeaders);
        }
        // Verify the native classroom is still readable by this exact owner.
        const store = await getOwnerScopedDocumentStore(principal);
        const document = await store.loadDocument(row.native_stage_id);
        if (!document) {
          await client.query('ROLLBACK');
          return ownerNotFound(responseHeaders);
        }
        const nextVersion = latestVersion + 1;
        await client.query(
          `INSERT INTO edu_course_versions
             (organization_id, course_id, version_number, outline, source_material_refs, created_by)
           VALUES ($1, $2, $3, $4::jsonb, '[]'::jsonb, $5)`,
          [
            school.organization_id,
            id,
            nextVersion,
            JSON.stringify({ ...parsed.data.outline, nativeStageId: row.native_stage_id, nativeStageTitle: document.stage.name }),
            principal.ownerId,
          ],
        );
        await client.query(
          `UPDATE edu_courses SET title = $3, updated_at = now()
            WHERE organization_id = $1 AND id = $2`,
          [school.organization_id, id, parsed.data.outline.courseTitle],
        );
        await client.query('COMMIT');
        return withOwnerResponseHeaders(apiSuccess({ courseId: id, versionNumber: nextVersion }), responseHeaders);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] append immutable course version failed', error);
      return ownerApiError('EDU_COURSE_VERSION_SAVE_FAILED', 503, '无法保存课程新版本，请检查数据库配置', responseHeaders);
    }
  });
}
