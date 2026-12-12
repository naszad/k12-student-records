import { apiFailure, limitQueries, readJson } from '@/lib/api';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runNaturalLanguageQuery } from '@/lib/nlq/executor';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({
  question: z.string().trim().min(1).max(500),
  preferLocal: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const json = await readJson(req);
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { status: 'rejected', errorMessage: 'Invalid question payload.' },
        { status: 400 },
      );
    }
    const limited = limitQueries();
    if (limited) return limited;
    const response = await runNaturalLanguageQuery(parsed.data.question, {
      preferLocal: parsed.data.preferLocal,
    });
    return NextResponse.json(response.status === 'error'
      ? { ...response, errorMessage: 'The database could not complete this query.' }
      : response);
  } catch (err) {
    return apiFailure(err, 'Unable to process this query.');
  }
}
