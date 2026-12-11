import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runNaturalLanguageQuery } from '@/lib/nlq/executor';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({
  question: z.string().min(1).max(500),
  preferLocal: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const json = await req.json();
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { status: 'rejected', errorMessage: 'Invalid question payload.' },
        { status: 400 },
      );
    }
    const response = await runNaturalLanguageQuery(parsed.data.question, {
      preferLocal: parsed.data.preferLocal,
    });
    return NextResponse.json(response);
  } catch (err) {
    return NextResponse.json(
      {
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Unexpected server error.',
      },
      { status: 500 },
    );
  }
}
