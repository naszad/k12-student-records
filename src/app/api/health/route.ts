import { NextResponse } from 'next/server';
import { readonlyPool } from '@/db/readonly';
import { appPool } from '@/db';
import { getLlmRuntimeStatus } from '@/lib/nlq/llm-translator';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [res] = await Promise.all([readonlyPool.query(
      'SELECT demo_as_of_date()::text AS as_of_date, (SELECT COUNT(*)::int FROM student_profiles) AS students',
    ), appPool.query('SELECT 1 FROM assistant_chats LIMIT 1')]);
    return NextResponse.json({
      ok: true,
      asOfDate: res.rows[0]?.as_of_date,
      students: res.rows[0]?.students,
      llm: getLlmRuntimeStatus(),
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Database unavailable.' },
      { status: 503 },
    );
  }
}
