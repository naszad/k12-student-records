import { type NextRequest, NextResponse } from 'next/server';
import { getTeacherRosterData, getTeachersList } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const teachers = await getTeachersList();
  const teacherId = searchParams.get('teacherId') ?? teachers[0]?.userId ?? '';
  const sections = teacherId ? await getTeacherRosterData(teacherId) : [];
  return NextResponse.json({ teachers, selectedTeacherId: teacherId, sections });
}
