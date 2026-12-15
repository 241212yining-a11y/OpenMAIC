import 'server-only';

import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { addPaperImage } from '@/lib/server/edu/precise-learning-client';
import { getEduPool, sameOriginRequest } from '@/lib/server/edu/managed-accounts';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { apiSuccess } from '@/lib/server/api-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BYTES = 10 * 1024 * 1024;
const paramsSchema = z.object({ jobId: z.string().uuid() });

type Teacher = { id: string; organization_id: string };
async function resolveTeacher(principal: OwnerPrincipal): Promise<Teacher | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const r = await getEduPool().query<Teacher>(
    `SELECT m.id,m.organization_id FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role='teacher'
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return r.rows.length === 1 ? r.rows[0] : null;
}
function signingSecret() {
  const value = process.env.EDU_PAPER_IMAGE_SIGNING_SECRET?.trim();
  if (!value || value.length < 32) throw new Error('EDU_PAPER_IMAGE_SIGNING_SECRET must be at least 32 characters');
  return value;
}
function signedImageUrl(imageId: string) {
  const base = process.env.EDU_PAPER_IMAGE_PUBLIC_BASE_URL?.trim();
  if (!base) throw new Error('EDU_PAPER_IMAGE_PUBLIC_BASE_URL is not configured');
  const origin = new URL(base);
  if (origin.protocol !== 'https:') throw new Error('Paper image public base URL must use HTTPS');
  const expires = Math.floor(Date.now() / 1000) + 15 * 60;
  const signature = createHmac('sha256', signingSecret()).update(imageId + '.' + expires).digest('hex');
  return new URL('/api/edu/paper-analysis/images/' + imageId + '?expires=' + expires + '&signature=' + signature, origin).toString();
}
function detectImage(bytes: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const safeName = (name: string) => path.basename(name).replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 120) || 'paper-image';

export async function POST(request: Request, context: { params: Promise<{ jobId: string }> }) {
  if (!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  const { jobId } = await context.params;
  if (!paramsSchema.safeParse({ jobId }).success) return ownerApiError('INVALID_JOB_ID',400,'任务 ID 无效',new Headers());
  return withRequestOwner(request, async (principal, headers) => {
    const teacher = await resolveTeacher(principal);
    if (!teacher) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要有效的学校教师身份',headers);
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) return ownerApiError('IMAGE_REQUIRED',400,'请选择一张试卷图片',headers);
    if (file.size < 1 || file.size > MAX_BYTES) return ownerApiError('IMAGE_SIZE_INVALID',413,'单张图片不能超过 10 MB',headers);
    const bytes = Buffer.from(await file.arrayBuffer());
    const mimeType = detectImage(bytes);
    if (!mimeType || file.type !== mimeType) return ownerApiError('IMAGE_TYPE_INVALID',415,'仅支持真实格式为 JPEG、PNG 或 WebP 的图片',headers);
    const pool = getEduPool();
    const job = await pool.query<{
      id: string; session_id: string; status: string; subject_id: number | null;
      grade_group: number | null; grade_id: number | null; knowledge_version_id: string | null;
      enable_step_grading: boolean; organization_id: string;
    }>(
      `SELECT j.id,j.session_id,j.status,j.subject_id,j.grade_group,j.grade_id,j.knowledge_version_id,
              j.enable_step_grading,j.organization_id
         FROM edu_paper_analysis_jobs j
        WHERE j.id=$1 AND j.organization_id=$2
          AND j.status IN ('created','uploading')
          AND EXISTS (SELECT 1 FROM edu_class_members cm
            WHERE cm.organization_id=j.organization_id AND cm.class_id=j.class_id
              AND cm.membership_id=$3 AND cm.member_type='teacher')`,
      [jobId,teacher.organization_id,teacher.id]);
    if (job.rowCount !== 1) return ownerApiError('JOB_NOT_FOUND',404,'批改任务不存在或当前教师无权操作',headers);
    const imageId = randomUUID();
    const extension = mimeType === 'image/jpeg' ? '.jpg' : mimeType === 'image/png' ? '.png' : '.webp';
    const storageKey = jobId + '/' + imageId + extension;
    const root = path.resolve(process.env.EDU_PAPER_IMAGES_DIR?.trim() || path.join(process.cwd(),'data','edu-paper-images'));
    const filePath = path.resolve(root, storageKey);
    if (!filePath.startsWith(root + path.sep)) return ownerApiError('INVALID_STORAGE_PATH',500,'图片存储路径配置无效',headers);
    try {
      await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
      await writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 });
      const imageUrl = signedImageUrl(imageId);
      // Persist metadata before registration: the vendor may fetch image_url immediately.
      await pool.query(
        `INSERT INTO edu_paper_analysis_images
          (id,organization_id,job_id,storage_key,original_name,mime_type,byte_size,vendor_image_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [imageId,teacher.organization_id,jobId,storageKey,safeName(file.name),mimeType,bytes.length,imageId]);
      const vendor = await addPaperImage({
        sessionId: job.rows[0].session_id,
        imageId,
        imageUrl,
        ...(job.rows[0].subject_id == null ? {} : { subjectId: job.rows[0].subject_id }),
        ...(job.rows[0].grade_group == null ? {} : { gradeGroup: job.rows[0].grade_group as 1 | 2 | 3 }),
        ...(job.rows[0].grade_id == null ? {} : { gradeId: job.rows[0].grade_id }),
        ...(job.rows[0].knowledge_version_id == null ? {} : { knowledgeVersionId: job.rows[0].knowledge_version_id }),
        enableStepGrading: job.rows[0].enable_step_grading,
      });
      if (vendor.status !== 'ok' || vendor.image_id !== imageId) {
        throw new Error('Precise Learning did not confirm image registration');
      }
      await pool.query(
        `UPDATE edu_paper_analysis_images SET vendor_registered_at=now()
          WHERE id=$1 AND organization_id=$2`,
        [imageId,teacher.organization_id]);
      await pool.query(
        `UPDATE edu_paper_analysis_jobs SET status='uploading',updated_at=now() WHERE id=$1 AND organization_id=$2`,
        [jobId,teacher.organization_id]);
      const response = withOwnerResponseHeaders(apiSuccess({ imageId, imageUrlExpiresInSeconds: 900, vendorMessage: vendor.message ?? null }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch (error) {
      await pool.query('DELETE FROM edu_paper_analysis_images WHERE id=$1 AND organization_id=$2', [imageId,teacher.organization_id]).catch(() => undefined);
      await unlink(filePath).catch(() => undefined);
      console.error('[edu] paper image upload/register failed',error);
      return ownerApiError('PAPER_IMAGE_REGISTER_FAILED',502,'图片上传或精准学登记失败，请检查服务配置及接口响应',headers);
    }
  });
}
