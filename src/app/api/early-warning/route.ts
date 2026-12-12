import { type NextRequest, NextResponse } from 'next/server';
import { getEarlyWarningData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('mode') ?? 'scenario1';
  const schoolId = searchParams.get('schoolId') ?? 'all';
  const gradeParam = searchParams.get('gradeLevel');
  if ((mode !== 'scenario1' && mode !== 'ml') ||
      !['all', 'ORG-HS-01', 'ORG-K8-01'].includes(schoolId) ||
      (gradeParam && !/^(all|[0-9]|1[0-2])$/.test(gradeParam))) {
    return NextResponse.json({ error: 'Invalid early-warning filters.' }, { status: 400 });
  }
  const gradeLevel =
    gradeParam !== null && gradeParam !== '' && gradeParam !== 'all'
      ? Number(gradeParam)
      : undefined;

  const data = await getEarlyWarningData({ mode, schoolId, gradeLevel });
  return NextResponse.json({ mode, ...data });
}
