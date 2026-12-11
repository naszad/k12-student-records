import { NextRequest, NextResponse } from 'next/server';
import { getEarlyWarningData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('mode') === 'ml' ? 'ml' : 'scenario1';
  const schoolId = searchParams.get('schoolId') ?? 'all';
  const gradeParam = searchParams.get('gradeLevel');
  const gradeLevel =
    gradeParam !== null && gradeParam !== '' && gradeParam !== 'all'
      ? Number(gradeParam)
      : undefined;

  const data = await getEarlyWarningData({ mode, schoolId, gradeLevel });
  return NextResponse.json({ mode, ...data });
}
