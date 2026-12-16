import 'server-only';

import type { NextRequest } from 'next/server';
import type { AppDocument } from '@/lib/document-store/persistence-types';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { ownerNotFound, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveEduStageStudentAccess } from '@/lib/server/edu/classroom-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ stageId: string }> };

/**
 * Reduce the native document to the material a student may read.
 *
 * Playback actions, teacher/agent configuration, private outline prompts,
 * discussion state and PBL runtime payloads are intentionally not exposed.
 * Interactive HTML/URL content is passed through for a sandboxed student iframe.
 * Quiz answer keys and
 * teacher-authored analyses are also removed before serialization.
 */
function toStudentDocument(document: AppDocument) {
  const scenes = [...document.scenes]
    .sort((a, b) => a.order - b.order)
    .map((scene) => {
      const base = {
        id: scene.id,
        stageId: scene.stageId,
        title: scene.title,
        order: scene.order,
      };

      if (scene.type === 'slide' && scene.content.type === 'slide') {
        const studentCanvas = { ...scene.content.canvas };
        // Speaker notes belong to the teacher and must never reach student clients.
        delete studentCanvas.script;
        return {
          ...base,
          type: 'slide',
          content: {
            type: 'slide',
            canvas: studentCanvas,
          },
        };
      }

      if (scene.type === 'interactive' && scene.content.type === 'interactive') {
        return {
          ...base,
          type: 'interactive',
          content: {
            type: 'interactive',
            html: scene.content.html,
            url: scene.content.url,
          },
        };
      }

      if (scene.type === 'quiz' && scene.content.type === 'quiz') {
        return {
          ...base,
          type: 'quiz',
          content: {
            type: 'quiz',
            questions: scene.content.questions.map((question) => ({
              id: question.id,
              type: question.type,
              question: question.question,
              ...(question.options
                ? {
                    options: question.options.map((option) => ({
                      label: option.label,
                      value: option.value,
                    })),
                  }
                : {}),
            })),
          },
        };
      }

      return {
        ...base,
        type: 'unsupported',
        content: { type: 'unsupported' },
      };
    });

  return {
    stage: {
      id: document.stage.id,
      name: document.stage.name,
    },
    scenes,
  };
}

/**
 * Student-facing read adapter for Edu classrooms.
 *
 * Never pass a student principal to the native owner-scoped store: native
 * ownership belongs to the teacher who created the stage. Instead, resolve
 * the teacher owner from the private Edu course link after validating the
 * student's trusted identity, active class membership and explicit
 * per-class publication. The stage id is not an access token.
 */
export async function GET(request: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) {
    return new Response('Not found', { status: 404 });
  }

  return withRequestOwner(request, async (principal, responseHeaders) => {
    const { stageId } = await params;
    if (!/^stage-[A-Za-z0-9_-]{4,80}$/.test(stageId)) {
      return ownerNotFound(responseHeaders);
    }

    try {
      const access = await resolveEduStageStudentAccess(principal, stageId);
      if (!access?.isStudent || !access.allowed || !access.ownerId) {
        return ownerNotFound(responseHeaders);
      }

      const store = await getOwnerScopedDocumentStore(access.ownerId);
      const document = await store.loadDocument(stageId);
      if (!document) return ownerNotFound(responseHeaders);

      const response = ownerJson(
        {
          courseId: access.courseId,
          courseTitle: access.courseTitle,
          document: toStudentDocument(document),
        },
        200,
        responseHeaders,
      );
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      console.error('[edu] student classroom adapter failed', {
        stageId,
        error: error instanceof Error ? error.message : String(error),
      });
      return ownerNotFound(responseHeaders);
    }
  });
}
