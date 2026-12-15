/**
 * POST /api/stages/[id]/publish — make a document-backed course public.
 *
 * Owner-only, and only for a principal holding the `course:publish` role. An
 * anonymous owner is refused with the reference's `login_required` (a
 * published course is a durable public artifact, so it needs a real account,
 * not an anonymous cookie partition); any other principal without the role is
 * refused with `forbidden`.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { setStagePublished } from '@/lib/persistence/stage-meta';
import { getStageAccessDb, isEduPrivateStage, resolveStageAccess } from '@/lib/server/stage-access';
import { OWNER_ROLES, principalHasRole } from '@/lib/server/identity/types';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    const { id: stageId } = await params;
    const { ownerId } = principal;
    try {
      if (!principalHasRole(principal, OWNER_ROLES.coursePublish)) {
        // An anonymous owner is asked to sign in; any other principal was
        // identified and simply lacks the role.
        return principal.kind === 'anonymous'
          ? NextResponse.json(
              { error: 'login_required' },
              { status: 401, headers: responseHeaders },
            )
          : NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders });
      }

      const access = await resolveStageAccess(stageId);
      if (!access) {
        return NextResponse.json({ error: 'not_found' }, { status: 404, headers: responseHeaders });
      }
      if (access.ownerId !== ownerId) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders });
      }

      // Serialize publication against Edu course registration. Registration
      // takes the same transaction-scoped lock before linking and privatizing
      // a stage, so a concurrent generic publish cannot win after the link.
      type PrivacyClient = {
        query<TRow extends Record<string, unknown>>(
          sql: string,
          params?: unknown[],
        ): Promise<{ rows: TRow[] }>; 
        release(): void;
      };
      const pool = await getStageAccessDb() as unknown as { connect(): Promise<PrivacyClient> };
      const client = await pool.connect();
      let publishedAt: number | null = null;
      try {
        await client.query('BEGIN');
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('edu-stage-privacy'), hashtext($1))`,
          [stageId],
        );
        if (await isEduPrivateStage(stageId, client)) {
          await client.query('ROLLBACK');
          return NextResponse.json(
            { error: 'edu_course_private', message: '学校课程不能发布到 OpenMAIC 公共课程空间' },
            { status: 403, headers: responseHeaders },
          );
        }
        const current = await client.query<{
          is_public: boolean;
          published_at: number | string | null;
        }>(
          `SELECT is_public, published_at FROM stage_meta WHERE stage_id = $1 FOR UPDATE`,
          [stageId],
        );
        if (!current.rows[0]) {
          await client.query('ROLLBACK');
          return NextResponse.json(
            { error: 'not_found' },
            { status: 404, headers: responseHeaders },
          );
        }
        if (current.rows[0].is_public === true) {
          publishedAt = current.rows[0].published_at === null
            ? access.publishedAt
            : Number(current.rows[0].published_at);
        } else {
          publishedAt = Date.now();
          await setStagePublished(
            client as unknown as Parameters<typeof setStagePublished>[0],
            stageId,
            true,
            publishedAt,
          );
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }

      console.info('Stage published', { stageId, ownerId });
      return NextResponse.json(
        { success: true, publishedAt, name: access.name },
        { status: 200, headers: responseHeaders },
      );
    } catch (error) {
      console.error('Failed to publish stage', {
        stageId,
        error: error instanceof Error ? error.message : String(error),
      });
      return NextResponse.json(
        { error: 'internal_error' },
        { status: 500, headers: responseHeaders },
      );
    }
  });
}
