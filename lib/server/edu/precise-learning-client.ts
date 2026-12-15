import 'server-only';

import { createHmac, randomUUID } from 'node:crypto';

const DEFAULT_BASE_URL = 'https://atms-api-test.100tal.com/aixue/api';

export class PreciseLearningConfigurationError extends Error {
  constructor() {
    super('Precise Learning API credentials are not configured');
    this.name = 'PreciseLearningConfigurationError';
  }
}

export class PreciseLearningApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly responseBody: string,
  ) {
    super(message);
    this.name = 'PreciseLearningApiError';
  }
}

function getConfig() {
  const appId = process.env.PRECISE_LEARNING_APP_ID?.trim();
  const appSecret = process.env.PRECISE_LEARNING_APP_SECRET?.trim();
  const baseUrl = (process.env.PRECISE_LEARNING_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  if (!appId || !appSecret) throw new PreciseLearningConfigurationError();
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('Precise Learning API must use HTTPS');
  return { appId, appSecret, baseUrl: parsed.toString().replace(/\/+$/, '') };
}

function sign(method: string, path: string, timestamp: string, nonce: string, payload: string, secret: string) {
  const source = [method.toUpperCase(), path, timestamp, nonce, payload].join('|');
  return createHmac('sha256', secret).update(source, 'utf8').digest('hex');
}

async function postJson<T>(path: string, payload: unknown): Promise<T> {
  const config = getConfig();
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = sign('POST', path, timestamp, nonce, body, config.appSecret);
  const response = await fetch(config.baseUrl + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-App-Id': config.appId,
      'X-Nonce': nonce,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
    },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  const responseBody = await response.text();
  if (!response.ok) throw new PreciseLearningApiError('Precise Learning request failed', response.status, responseBody.slice(0, 4000));
  try {
    return JSON.parse(responseBody) as T;
  } catch {
    throw new PreciseLearningApiError('Precise Learning returned invalid JSON', response.status, responseBody.slice(0, 4000));
  }
}

export type PaperImageInput = {
  sessionId: string;
  imageId: string;
  imageUrl: string;
  subjectId?: number;
  gradeGroup?: number;
  gradeId?: number;
  knowledgeVersionId?: string;
  isNewVersion?: 0 | 1;
  enableImageCorrection?: boolean;
  enableStepGrading?: boolean;
};

export type PaperAnalysisInput = {
  sessionId: string;
  imageIds: string[];
  subjectId?: number;
  gradeGroup?: number;
  gradeId?: number;
  knowledgeVersionId?: string;
  isNewVersion?: 0 | 1;
  enableLearningProfileUpdate?: boolean;
  enableAnalysis?: boolean;
  enableStepGrading?: boolean;
};

export type PreciseSseEvent = {
  event?: string;
  [key: string]: unknown;
};

export async function addPaperImage(input: PaperImageInput) {
  return postJson<{ status?: string; image_id?: string; session_id?: string; message?: string }>(
    '/diagnosis-api/v2/stream_paper_analysis/image',
    {
      action: 'add',
      session_id: input.sessionId,
      image_id: input.imageId,
      image_url: input.imageUrl,
      ...(input.subjectId === undefined ? {} : { subject_id: input.subjectId }),
      ...(input.gradeGroup === undefined ? {} : { grade_group: input.gradeGroup }),
      ...(input.gradeId === undefined ? {} : { grade_id: input.gradeId }),
      ...(input.knowledgeVersionId === undefined ? {} : { knowledge_version_id: input.knowledgeVersionId }),
      ...(input.isNewVersion === undefined ? {} : { is_new_version: input.isNewVersion }),
      enable_image_correction: input.enableImageCorrection ?? true,
      enable_step_grading: input.enableStepGrading ?? true,
    },
  );
}

export async function deletePaperImage(sessionId: string, imageId: string) {
  return postJson<{ success?: boolean }>(
    '/diagnosis-api/v2/stream_paper_analysis/image',
    { action: 'delete', session_id: sessionId, image_id: imageId },
  );
}

export async function* streamPaperAnalysis(input: PaperAnalysisInput, signal?: AbortSignal): AsyncGenerator<PreciseSseEvent> {
  const config = getConfig();
  const path = '/diagnosis-api/v2/stream_paper_analysis';
  const body = JSON.stringify({
    session_id: input.sessionId,
    image_ids: input.imageIds,
    ...(input.subjectId === undefined ? {} : { subject_id: input.subjectId }),
    ...(input.gradeGroup === undefined ? {} : { grade_group: input.gradeGroup }),
    ...(input.gradeId === undefined ? {} : { grade_id: input.gradeId }),
    ...(input.knowledgeVersionId === undefined ? {} : { knowledge_version_id: input.knowledgeVersionId }),
    ...(input.isNewVersion === undefined ? {} : { is_new_version: input.isNewVersion }),
    trust_subject_grade_flag: false,
    enable_learning_profile_update: input.enableLearningProfileUpdate ?? false,
    enable_analysis: input.enableAnalysis ?? true,
    enable_step_grading: input.enableStepGrading ?? true,
  });
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = sign('POST', path, timestamp, nonce, body, config.appSecret);
  const response = await fetch(config.baseUrl + path, {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      'X-App-Id': config.appId,
      'X-Nonce': nonce,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
    },
    body,
    cache: 'no-store',
    signal,
  });
  if (!response.ok || !response.body) {
    const responseBody = await response.text().catch(() => '');
    throw new PreciseLearningApiError('Precise Learning paper analysis failed to start', response.status, responseBody.slice(0, 4000));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match = /\r?\n\r?\n/.exec(buffer);
      while (match) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
        if (data) {
          try {
            const event = JSON.parse(data) as PreciseSseEvent;
            yield event;
          } catch {
            // Ignore non-JSON keep-alive frames; the upstream contract identifies business events in JSON data.
          }
        }
        match = /\r?\n\r?\n/.exec(buffer);
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const data = buffer.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (data) {
        try { yield JSON.parse(data) as PreciseSseEvent; } catch { /* ignore malformed terminal frame */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function getPaperAnalysisStatus(paperId: string) {
  const config = getConfig();
  const path = '/api/v2/stream_paper_analysis/complete';
  const query = new URLSearchParams({ paper_id: paperId }).toString();
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = sign('GET', path, timestamp, nonce, query, config.appSecret);
  const response = await fetch(config.baseUrl + path + '?' + query, {
    method: 'GET',
    headers: {
      'X-App-Id': config.appId,
      'X-Nonce': nonce,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  const responseBody = await response.text();
  if (!response.ok) throw new PreciseLearningApiError('Precise Learning status query failed', response.status, responseBody.slice(0, 4000));
  return JSON.parse(responseBody) as { paper_id: string; status: 'completed' | 'pending' | 'failed'; reason?: string; question_count?: number };
}
