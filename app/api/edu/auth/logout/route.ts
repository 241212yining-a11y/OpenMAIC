import 'server-only';

import { NextResponse } from 'next/server';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  clearSessionCookie,
  getEduPool,
  hashSessionToken,
  sameOriginRequest,
} from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function readSessionToken(request: Request): string | null {
  const raw = request.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === 'openmaic_edu_session') return value.join('=') || null;
  }
  return null;
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) return new Response('Forbidden', { status: 403 });
  return withRequestOwner(request, async (principal, responseHeaders) => {
    const token = readSessionToken(request);
    if (token && principal.kind === 'user' && principal.assurance === 'verified') {
      try {
        await getEduPool().query(
          `UPDATE edu_auth_sessions SET revoked_at = now()
            WHERE token_hash = $1 AND revoked_at IS NULL`,
          [hashSessionToken(token)],
        );
      } catch (error) {
        console.error('[edu] logout session revocation failed', error);
        return new Response('Logout unavailable', { status: 503, headers: responseHeaders });
      }
    }
    const response = NextResponse.json(
      { success: true },
      { status: 200, headers: responseHeaders },
    );
    response.headers.append('Set-Cookie', clearSessionCookie());
    response.headers.set('Cache-Control', 'no-store');
    return response;
  });
}
