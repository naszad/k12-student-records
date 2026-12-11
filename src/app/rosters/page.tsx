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
    <RostersClient
      teachers={teachers}
      initialTeacherId={initialTeacherId}
      initialSections={initialSections}
    />
  );
}
