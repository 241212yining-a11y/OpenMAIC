import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getEduPool } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isValidSignature(imageId: string, expiresText: string, supplied: string): boolean {
  const expires = Number(expiresText);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expires) || expires <= now || expires > now + 15 * 60 || !/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const secret = process.env.EDU_PAPER_IMAGE_SIGNING_SECRET?.trim();
  if (!secret || secret.length < 32) return false;
  const expected = createHmac('sha256', secret).update(imageId + '.' + expiresText).digest();
  const actual = Buffer.from(supplied, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request, context: { params: Promise<{ imageId: string }> }) {
  const { imageId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(imageId)) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const url = new URL(request.url);
  const expires = url.searchParams.get('expires') ?? '';
  const signature = url.searchParams.get('signature') ?? '';
  if (!isValidSignature(imageId, expires, signature)) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
  try {
    const result = await getEduPool().query<{ storage_key: string; mime_type: string }>(
      `SELECT storage_key,mime_type FROM edu_paper_analysis_images WHERE id=$1`, [imageId]);
    if (result.rowCount !== 1) return new Response('Not found', { status: 404 });
    const key = result.rows[0].storage_key;
    const keyParts = key.split('/');
    const validKey = keyParts.length === 2
      && /^[0-9a-f-]{36}$/i.test(keyParts[0])
      && keyParts[1].startsWith(imageId + '.')
      && ['.jpg', '.png', '.webp'].some((extension) => keyParts[1].endsWith(extension));
    if (!validKey) return new Response('Not found', { status: 404 });
    const root = path.resolve(process.env.EDU_PAPER_IMAGES_DIR?.trim() || path.join(process.cwd(),'data','edu-paper-images'));
    const filePath = path.resolve(root,key);
    if (!filePath.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
    const bytes = await readFile(filePath);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': result.rows[0].mime_type,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  } catch {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
