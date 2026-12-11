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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Section Grade Equity &amp; Acceptance Scenario 2
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Evaluates how grade distributions differ across sections of the same course after accounting for incoming student performance (prior-year GPA via OLS regression and incoming GPA band stratification).
        </p>
      </div>

      <SectionEquityClient
        courses={courses}
        initialCourseCode={equity.courseCode}
        initialSections={equity.sections}
        initialStratified={equity.stratified}
      />
    </div>
  );
}
