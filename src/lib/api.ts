import { NextResponse } from 'next/server';
import { z } from 'zod';

export const counselorId = 'USR-COUN-004';
export const pageContextSchema = z.object({
  pathname: z.string().min(1).max(200),
  studentNumber: z.string().max(64).optional(),
  courseCode: z.string().max(64).optional(),
  schoolId: z.string().max(64).optional(),
});

export function normalizePageContext(raw: unknown) {
  return pageContextSchema.safeParse(raw).data ?? { pathname: '/' };
}

export class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Count streamed bytes as well as checking Content-Length in middleware.
export async function readJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 16384) {
      await reader.cancel();
      throw new RequestError(413, 'Request body is too large.');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  if (!text.trim()) return undefined;
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Expected application/json.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RequestError(400, 'Invalid JSON request body.');
  }
}

export function apiFailure(error: unknown, fallback: string) {
  if (error instanceof RequestError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error(fallback, error instanceof Error ? error.name : 'unknown');
  return NextResponse.json({ error: fallback }, { status: 500 });
}

// One counselor per instance. A shared counter covers both paid model routes.
const state = globalThis as typeof globalThis & { k12QueryTimes?: number[] };
export function limitQueries(now = Date.now()) {
  state.k12QueryTimes ??= [];
  const times = state.k12QueryTimes;
  while (times.length && times[0] <= now - 60000) times.shift();
  if (times.length >= 30) {
    return NextResponse.json({ error: 'Too many queries. Try again in a minute.' }, {
      status: 429, headers: { 'Retry-After': String(Math.ceil((times[0] + 60000 - now) / 1000)) },
    });
  }
  times.push(now);
}
