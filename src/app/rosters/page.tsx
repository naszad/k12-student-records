import { RostersClient } from '@/components/RostersClient';
import { getTeacherRosterData, getTeachersList } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function RostersPage() {
  const teachers = await getTeachersList();
  const initialTeacherId = teachers[0]?.userId ?? '';
  const initialSections = initialTeacherId
    ? await getTeacherRosterData(initialTeacherId)
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Teacher Portal · Section Rosters &amp; Longitudinal Grades
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Provides teachers read access to active section rosters via OneRoster{' '}
          <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-xs">enrollments</code>, showing MP1–MP3 scores, SQL-derived letter grades, and 30-day attendance.
        </p>
      </div>

      <RostersClient
        teachers={teachers}
        initialTeacherId={initialTeacherId}
        initialSections={initialSections}
      />
    </div>
  );
}
