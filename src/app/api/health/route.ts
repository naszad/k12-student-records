import { NextResponse } from 'next/server';
import { adminPool } from '@/db';
import { getLlmRuntimeStatus } from '@/lib/nlq/llm-translator';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await adminPool.query(
      'SELECT demo_as_of_date()::text AS as_of_date, (SELECT COUNT(*)::int FROM student_profiles) AS students',
    );
    return NextResponse.json({
      ok: true,
      asOfDate: res.rows[0]?.as_of_date,
      students: res.rows[0]?.students,
      llm: getLlmRuntimeStatus(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Health check failed' },
      { status: 500 },
    );
  }
}
