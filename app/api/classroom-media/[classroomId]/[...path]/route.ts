import { promises as fs, createReadStream, type ReadStream } from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import {
  CLASSROOMS_DIR,
  classroomMediaMimeType,
  isValidClassroomId,
} from '@/lib/server/classroom-storage';
import { parseRangeHeader } from '@/lib/server/http-range';
import { readStageAccessIncludingDeleted } from '@/lib/server/stage-access';
import { resolveEduStageStudentAccess } from '@/lib/server/edu/classroom-access';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { createLogger } from '@/lib/logger';

const log = createLogger('ClassroomMedia');

const SUCCESS_CACHE_HEADERS = {
  'Cache-Control': 'private, max-age=300, must-revalidate',
} as const;
const ERROR_CACHE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

/** Bridge a fs ReadStream into a web ReadableStream, propagating errors and cancel. */
function toWebStream(stream: ReadStream): ReadableStream {
  return new ReadableStream({
    start(controller) {
      stream.on('data', (chunk: Buffer | string) => controller.enqueue(chunk));
      stream.on('end', () => controller.close());
      stream.on('error', (err) => controller.error(err));
    },
    cancel() {
      stream.destroy();
    },
  });
}

async function serveMedia(
  req: NextRequest,
  classroomId: string,
  pathSegments: string[],
  responseHeaders: Headers,
  noStore = false,
) {
  const joined = pathSegments.join('/');
  if (joined.includes('..') || pathSegments.some((segment) => segment.includes('\\0'))) {
    return NextResponse.json(
      { error: 'Invalid path' },
      { status: 400, headers: ERROR_CACHE_HEADERS },
    );
  }

  const subDir = pathSegments[0];
  if (subDir !== 'media' && subDir !== 'audio') {
    return NextResponse.json(
      { error: 'Invalid path' },
      { status: 404, headers: ERROR_CACHE_HEADERS },
    );
  }

  const filePath = path.join(CLASSROOMS_DIR, classroomId, ...pathSegments);
  const resolvedBase = path.resolve(CLASSROOMS_DIR, classroomId);

  try {
    const nativeAccess = await readStageAccessIncludingDeleted(classroomId);
    if (nativeAccess !== null && nativeAccess.deletedAt !== null) {
      return NextResponse.json(
        { error: 'Not found' },
        { status: 404, headers: ERROR_CACHE_HEADERS },
      );
    }

    const realPath = await fs.realpath(filePath);
    if (!realPath.startsWith(resolvedBase + path.sep) && realPath !== resolvedBase) {
      return NextResponse.json(
        { error: 'Not found' },
        { status: 404, headers: ERROR_CACHE_HEADERS },
      );
    }

    const stat = await fs.stat(realPath);
    if (!stat.isFile()) {
      return NextResponse.json(
        { error: 'Not found' },
        { status: 404, headers: ERROR_CACHE_HEADERS },
      );
    }

    const ext = path.extname(realPath).toLowerCase();
    const contentType = classroomMediaMimeType(ext) ?? 'application/octet-stream';
    const range = parseRangeHeader(req.headers.get('range'), stat.size);

    if (range.kind === 'unsatisfiable') {
      return new NextResponse(null, {
        status: 416,
        headers: {
          ...ERROR_CACHE_HEADERS,
          'Content-Range': `bytes */${stat.size}`,
        },
      });
    }

    if (range.kind === 'range') {
      const stream = createReadStream(realPath, { start: range.start, end: range.end });
      return new NextResponse(toWebStream(stream), {
        status: 206,
        headers: {
          ...(noStore ? ERROR_CACHE_HEADERS : SUCCESS_CACHE_HEADERS),
          'Content-Type': contentType,
          'Content-Length': String(range.end - range.start + 1),
          'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          ...Object.fromEntries(responseHeaders),
        },
      });
    }

    return new NextResponse(toWebStream(createReadStream(realPath)), {
      status: 200,
      headers: {
        ...(noStore ? ERROR_CACHE_HEADERS : SUCCESS_CACHE_HEADERS),
        'Content-Type': contentType,
        'Content-Length': String(stat.size),
        'Accept-Ranges': 'bytes',
        ...Object.fromEntries(responseHeaders),
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return NextResponse.json(
        { error: 'Not found' },
        { status: 404, headers: ERROR_CACHE_HEADERS },
      );
    }
    log.error(
      `Classroom media serving failed [classroomId=${classroomId}, path=${joined}]:`,
      error,
    );
    return NextResponse.json(
      { error: 'Internal error' },
      { status: 500, headers: ERROR_CACHE_HEADERS },
    );
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ classroomId: string; path: string[] }> },
) {
  const { classroomId, path: pathSegments } = await params;
  if (!isValidClassroomId(classroomId)) {
    return NextResponse.json(
      { error: 'Invalid classroom ID' },
      { status: 400, headers: ERROR_CACHE_HEADERS },
    );
  }

  // Always resolve the server principal before deciding whether this is an
  // Edu stage. For Edu-linked stages, the stage id is not a bearer capability:
  // a trusted student must have an active class membership and an explicit
  // publication row. Legacy non-Edu media retains its upstream behavior.
  return withRequestOwner(req, async (principal, responseHeaders) => {
    const eduAccess = await resolveEduStageStudentAccess(principal, classroomId);
    if (eduAccess !== null && (!eduAccess.allowed || !eduAccess.ownerId)) {
      return NextResponse.json(
        { error: 'Not found' },
        { status: 404, headers: { ...ERROR_CACHE_HEADERS, ...Object.fromEntries(responseHeaders) } },
      );
    }
    return serveMedia(req, classroomId, pathSegments, responseHeaders, eduAccess?.isStudent === true);
  });
}
