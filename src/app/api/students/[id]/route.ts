import { type NextRequest, NextResponse } from 'next/server';
import { getStudentProfileData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const data = await getStudentProfileData(id);
  if (!data) {
    return NextResponse.json({ error: 'Student not found' }, { status: 404 });
  }
  return NextResponse.json(data);
}
