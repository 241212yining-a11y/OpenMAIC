import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { MAX_START_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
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

const createSchema = z.object({
  stageId: z.string().regex(/^stage-[A-Za-z0-9_-]{4,80}$/),
  title: z.string().trim().min(1).max(160),
  subject: z.string().trim().min(1).max(80),
  grade: z.string().trim().min(1).max(80),
  durationMinutes: z.number().int().min(5).max(240),
  outline: z.object({
    courseTitle: z.string().trim().min(1).max(160),
    learningObjectives: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
    sections: z.array(z.object({
      title: z.string().trim().min(1).max(120),
      durationMinutes: z.number().int().min(1).max(240),
      teacherActions: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
      studentActivities: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
      assessment: z.string().trim().min(1).max(1000),
    })).min(1).max(16),
  }),
});

type Membership = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };

async function resolveMembership(principal: OwnerPrincipal): Promise<Membership | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<Membership>(
    `SELECT m.id, m.organization_id, m.role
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
  return result.rows.length === 1 ? result.rows[0] : null;
}

async function resolveSchool(principal: OwnerPrincipal, responseHeaders: Headers): Promise<{ membership: Membership | null; response: Response | null }> {
  try {
    const membership = await resolveMembership(principal);
    if (!membership) {
      return { membership: null, response: ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders) };
    }
    return { membership, response: null };
  } catch (error) {
    console.error('[edu] course library membership lookup failed', error);
    return { membership: null, response: ownerApiError('EDU_IDENTITY_NOT_READY', 503, '学校身份服务或数据库尚未配置，请联系管理员', responseHeaders) };
  }
}

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const school = await resolveSchool(principal, responseHeaders);
    if (school.response || !school.membership) return school.response ?? ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
    const membership = school.membership;
    try {
      const result = await getPool().query(
        `SELECT c.id, c.native_stage_id AS "stageId", c.title, c.subject,
                c.grade_label AS "grade", c.duration_minutes AS "durationMinutes",
                c.status, c.updated_at AS "updatedAt",
                (c.owner_membership_id = $2) AS "isOwnedByMe",
                v.version_number AS "latestVersion"
           FROM edu_courses AS c
           LEFT JOIN LATERAL (
             SELECT version_number FROM edu_course_versions
              WHERE organization_id = c.organization_id AND course_id = c.id
              ORDER BY version_number DESC LIMIT 1
           ) AS v ON true
          WHERE c.organization_id = $1
          ORDER BY c.updated_at DESC
          LIMIT 200`,
        [membership.organization_id, membership.id],
      );
      return withOwnerResponseHeaders(apiSuccess({ courses: result.rows, currentRole: membership.role }), responseHeaders);
    } catch (error) {
      console.error('[edu] course library list failed', error);
      return ownerApiError('EDU_COURSE_LIBRARY_UNAVAILABLE', 503, '学校课程库尚未初始化，请先执行数据库迁移', responseHeaders);
    }
  });
}

export async function POST(request: Request) {
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const body = await readJsonBody(request, MAX_START_BODY_BYTES);
    if (!body.ok) return ownerApiError('INVALID_REQUEST', body.status, body.message, responseHeaders);
    const parsed = createSchema.safeParse(body.value);
    if (!parsed.success) {
      return ownerApiError('INVALID_INPUT', 400, '课程信息不完整，无法保存到学校课程库', responseHeaders);
    }
    const school = await resolveSchool(principal, responseHeaders);
    if (school.response || !school.membership) return school.response ?? ownerApiError('TEACHER_ACCESS_REQUIRED', 403, '当前账号尚未绑定唯一且有效的学校教师身份', responseHeaders);
    const membership = school.membership;

    // The native document store is the ownership boundary. A stage id from a
    // client is never trusted until this principal can load that exact document.
    try {
      const store = await getOwnerScopedDocumentStore(principal);
      const document = await store.loadDocument(parsed.data.stageId);
      if (!document) return ownerNotFound(responseHeaders);
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        // Match the native publish endpoint's transaction lock so registration
        // and generic publication cannot race each other.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('edu-stage-privacy'), hashtext($1))`,
          [parsed.data.stageId],
        );
        const inserted = await client.query(
          `INSERT INTO edu_courses
             (organization_id, owner_membership_id, native_stage_id, title, subject, grade_label, duration_minutes, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
           ON CONFLICT (organization_id, native_stage_id) WHERE native_stage_id IS NOT NULL
           DO NOTHING
           RETURNING id`,
          [
            membership.organization_id,
            membership.id,
            parsed.data.stageId,
            parsed.data.title,
            parsed.data.subject,
            parsed.data.grade,
            parsed.data.durationMinutes,
          ],
        );
        let courseId = inserted.rows[0]?.id as string | undefined;
        let created = Boolean(courseId);
        if (!courseId) {
          const existing = await client.query(
            `SELECT id FROM edu_courses
              WHERE organization_id = $1 AND native_stage_id = $2
              FOR UPDATE`,
            [membership.organization_id, parsed.data.stageId],
          );
          courseId = existing.rows[0]?.id as string | undefined;
        }
        if (!courseId) throw new Error('course link could not be resolved');
        let versionNumber = 1;
        if (created) {
          await client.query(
            `INSERT INTO edu_course_versions
               (organization_id, course_id, version_number, outline, source_material_refs, created_by)
             VALUES ($1, $2, 1, $3::jsonb, '[]'::jsonb, $4)`,
            [
              membership.organization_id,
              courseId,
              JSON.stringify({
                ...parsed.data.outline,
                nativeStageId: parsed.data.stageId,
                nativeStageTitle: document.stage.name,
              }),
              principal.ownerId,
            ],
          );
        } else {
          const latest = await client.query(
            `SELECT version_number FROM edu_course_versions
              WHERE organization_id = $1 AND course_id = $2
              ORDER BY version_number DESC LIMIT 1`,
            [membership.organization_id, courseId],
          );
          versionNumber = Number(latest.rows[0]?.version_number ?? 1);
        }
        // Linking a native stage into Edu is the privacy boundary: make it
        // private in the same transaction so an earlier OpenMAIC share state
        // cannot survive registration in the school course library.
        await client.query(
          `UPDATE stage_meta
              SET is_public = false, published_at = NULL
            WHERE stage_id = $1`,
          [parsed.data.stageId],
        );
        await client.query('COMMIT');
        return withOwnerResponseHeaders(
          apiSuccess({ courseId, stageId: parsed.data.stageId, versionNumber, created }),
          responseHeaders,
        );
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('[edu] save native classroom to school library failed', error);
      return ownerApiError('EDU_COURSE_SAVE_FAILED', 503, '无法保存到学校课程库，请检查数据库迁移及课程归属', responseHeaders);
    }
  });
}
