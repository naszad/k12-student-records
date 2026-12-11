import { SectionEquityClient } from '@/components/SectionEquityClient';
import { getMultiSectionCourses, getSectionEquityData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function SectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ courseCode?: string }>;
}) {
  const resolved = await searchParams;
  const courseCode = resolved.courseCode ?? 'HS-ALG2';
  const [courses, equity] = await Promise.all([
    getMultiSectionCourses(),
    getSectionEquityData(courseCode),
  ]);

  return (
    <SectionEquityClient
      courses={courses}
      initialCourseCode={equity.courseCode}
      initialSections={equity.sections}
      initialStratified={equity.stratified}
    />
  );
}
