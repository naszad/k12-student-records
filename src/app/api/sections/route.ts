import { type NextRequest, NextResponse } from 'next/server';
import { getMultiSectionCourses, getSectionEquityData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const courseCode = searchParams.get('courseCode') ?? 'HS-ALG2';
  const [courses, equity] = await Promise.all([
    getMultiSectionCourses(),
    getSectionEquityData(courseCode),
  ]);
  return NextResponse.json({ courses, ...equity });
}
