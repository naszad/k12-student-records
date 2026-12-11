import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  StudentAskAIButton,
  StudentGradeTrendChart,
  type MarkingPeriodPoint,
} from '@/components/StudentChartsClient';
import {
  GradeLetter,
  RiskBadge,
  StudentAvatar,
} from '@/components/ui/Primitives';
import { getStudentProfileData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

function deriveRiskTier(riskScore: number | null, isFlagged: boolean): string | null {
  if (isFlagged) return 'Flagged';
  if (riskScore === null) return null;
  if (riskScore >= 0.5) return 'High Risk';
  if (riskScore >= 0.25) return 'Watch';
  return 'On-Track';
}

export default async function StudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await getStudentProfileData(id);
  if (!data) {
    notFound();
  }

  const { student, enrollments, risk, similarPeers } = data;

  const activeEnrollments = enrollments.filter(
    (e: Record<string, unknown>) => e.status === 'active',
  );
  const decliningActiveCount = activeEnrollments.filter((e: Record<string, unknown>) =>
    Boolean(e.is_declining),
  ).length;
  const isScenario1AtRisk =
    student.attendanceRate30d < 0.85 && decliningActiveCount >= 2;

  const computePeriodAvg = (field: 'mp1_score' | 'mp2_score' | 'mp3_score') => {
    const nums = activeEnrollments
      .map((e: Record<string, unknown>) => e[field])
      .filter((v): v is number | string => v !== null && v !== undefined)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    return {
      avgScore:
        nums.length > 0
          ? Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2))
          : null,
      courseCount: nums.length,
    };
  };

  const trendPoints: MarkingPeriodPoint[] = [
    { period: 'MP1', ...computePeriodAvg('mp1_score') },
    { period: 'MP2', ...computePeriodAvg('mp2_score') },
    { period: 'MP3', ...computePeriodAvg('mp3_score') },
  ];

  const riskFactors = (risk?.factors ?? []) as Array<{
    factorCode: string;
    contributionScore: number;
    explanation: string;
  }>;
  const maxFactorMag = Math.max(
    0.01,
    ...riskFactors.map((f) => Math.abs(f.contributionScore)),
  );

  const gradeLabel =
    student.gradeLevel === 0 ? 'Grade K' : `Grade ${student.gradeLevel}`;
  const priorGpaStr =
    student.priorYearGpa !== null ? student.priorYearGpa.toFixed(2) : 'N/A';

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div>
        <Link
          href="/early-warning"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-blue-600"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Early-Warning Analytics</span>
        </Link>
      </div>

      {/* EntryPoint-Signature StudentProfileHeader White Card */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex flex-wrap items-center gap-5">
            <StudentAvatar name={student.studentName} size="lg" />
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                  {student.studentName}
                </h1>
                {risk && (
                  <RiskBadge
                    tier={deriveRiskTier(risk.risk_score, Boolean(risk.is_flagged))}
                    flagged={Boolean(risk.is_flagged)}
                  />
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    isScenario1AtRisk
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-green-200 bg-green-50 text-green-800'
                  }`}
                >
                  {isScenario1AtRisk ? (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {isScenario1AtRisk ? 'Scenario 1: At-Risk' : 'Scenario 1: Clear'}
                </span>
              </div>

              <p className="text-sm font-medium text-gray-600">
                <span className="font-mono text-gray-800">{student.studentNumber}</span>
                {' • '}
                {gradeLabel}
                {' • '}
                {student.schoolName}
                {' • '}
                Counselor: {student.counselorName}
                {' • '}
                Prior GPA: <span className="font-semibold text-gray-900">{priorGpaStr}</span>
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-gray-500">
                <span className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-0.5 font-medium text-gray-700">
                  Incoming Band: {student.incomingBand}
                </span>
                <span className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-0.5 font-medium text-gray-700">
                  Enrolled: {student.enrollmentDate}
                </span>
                {risk && (
                  <span className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-0.5 font-mono font-medium text-gray-700">
                    ML Risk Score: {(risk.risk_score * 100).toFixed(1)}%
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="shrink-0">
            <StudentAskAIButton
              studentName={student.studentName}
              studentNumber={student.studentNumber}
            />
          </div>
        </div>
      </section>

      {/* 2-Column Responsive White Card Grid: Attendance KPIs + Marking Period Grade Trend */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Attendance KPI Card */}
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Attendance Overview</h2>
              <p className="mt-0.5 text-xs text-gray-500">
                Anchored to 2025-11-14 · Fall YTD{' '}
                <strong className="text-gray-800">
                  {(student.attendanceRateYtd * 100).toFixed(1)}%
                </strong>{' '}
                ({student.ytdAttendedDays}/{student.ytdInstructionalDays} days)
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Last 30d Rate
              </div>
              <div
                className={`mt-2 text-4xl font-bold tracking-tight tabular-nums ${
                  student.attendanceRate30d < 0.85 ? 'text-red-600' : 'text-gray-900'
                }`}
              >
                {(student.attendanceRate30d * 100).toFixed(1)}%
              </div>
              <div className="mt-1 text-xs text-gray-500">
                {student.attendedDays30d}/{student.instructionalDays30d} instructional days
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                September Absences
              </div>
              <div
                className={`mt-2 text-4xl font-bold tracking-tight tabular-nums ${
                  student.septMissedDays > 5 ? 'text-amber-700' : 'text-gray-900'
                }`}
              >
                {student.septMissedDays}
              </div>
              <div className="mt-1 text-xs text-gray-500">
                of {student.septInstructionalDays} Sept instructional days
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Tardies (30d)
              </div>
              <div className="mt-2 text-4xl font-bold tracking-tight tabular-nums text-gray-900">
                {student.tardies30d}
              </div>
              <div className="mt-1 text-xs text-gray-500">
                Window: 2025-10-16..2025-11-14
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Unexcused Absences
              </div>
              <div
                className={`mt-2 text-4xl font-bold tracking-tight tabular-nums ${
                  student.unexcusedAbsences30d > 0 ? 'text-red-600' : 'text-gray-900'
                }`}
              >
                {student.unexcusedAbsences30d}
              </div>
              <div className="mt-1 text-xs text-gray-500">
                {student.missedDays30d} total missed days (30d)
              </div>
            </div>
          </div>
        </div>

        {/* Marking Period Grade Trend (Recharts LineChart) */}
        <StudentGradeTrendChart points={trendPoints} />

        {/* Enrollments & Grade History DataTable Card (spans full 2 cols) */}
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Enrollments &amp; Grade History
              </h2>
              <p className="mt-0.5 text-xs text-gray-500">
                Active and dropped OneRoster course enrollments across MP1, MP2, and MP3
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 font-medium text-gray-700">
                {activeEnrollments.length} active
              </span>
              {decliningActiveCount > 0 && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800">
                  {decliningActiveCount} declining
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
                <tr>
                  <th className="px-4 py-3">Course / Section</th>
                  <th className="px-4 py-3">Teacher</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Dates</th>
                  <th className="px-4 py-3 text-right">MP1</th>
                  <th className="px-4 py-3 text-right">MP2</th>
                  <th className="px-4 py-3 text-right">MP3</th>
                  <th className="px-4 py-3 text-center">Letter</th>
                  <th className="px-4 py-3 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {enrollments.map((enr: Record<string, unknown>, idx: number) => {
                  const isDropped = enr.status === 'dropped';
                  const isIncomplete =
                    Boolean(enr.is_incomplete) ||
                    (enr.status === 'active' && !enr.latest_letter);
                  const scoreDelta =
                    enr.score_delta !== null && enr.score_delta !== undefined
                      ? Number(enr.score_delta)
                      : null;
                  const latestScore =
                    enr.latest_score !== null && enr.latest_score !== undefined
                      ? Number(enr.latest_score)
                      : null;

                  return (
                    <tr
                      key={String(enr.enrollment_id)}
                      className={`${
                        isDropped
                          ? 'bg-gray-50 text-gray-400'
                          : idx % 2 === 0
                            ? 'bg-white'
                            : 'bg-gray-50/50'
                      } transition-colors hover:bg-blue-50/40`}
                    >
                      <td className="px-4 py-3">
                        <div
                          className={`font-medium ${
                            isDropped ? 'text-gray-500 line-through' : 'text-gray-900'
                          }`}
                        >
                          {String(enr.course_title)}
                        </div>
                        <div className="font-mono text-xs text-gray-500">
                          {String(enr.section_code)} · Pd {String(enr.period_number)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700">
                        {String(enr.teacher_name ?? '—')}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            enr.status === 'active'
                              ? 'border-green-200 bg-green-50 text-green-800'
                              : 'border-gray-200 bg-gray-100 text-gray-600'
                          }`}
                        >
                          {String(enr.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-600">
                        {String(enr.begin_date)}
                        {enr.end_date ? ` → ${String(enr.end_date)}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-gray-600">
                        {enr.mp1_score !== null && enr.mp1_score !== undefined
                          ? Number(enr.mp1_score).toFixed(1)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-gray-600">
                        {enr.mp2_score !== null && enr.mp2_score !== undefined
                          ? Number(enr.mp2_score).toFixed(1)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-gray-900">
                        {enr.mp3_score !== null && enr.mp3_score !== undefined
                          ? Number(enr.mp3_score).toFixed(1)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {enr.latest_letter ? (
                          <GradeLetter
                            letter={String(enr.latest_letter)}
                            score={latestScore}
                          />
                        ) : isIncomplete ? (
                          <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                            INC
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {scoreDelta !== null ? (
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                              Boolean(enr.is_declining)
                                ? 'bg-red-100 text-red-800'
                                : scoreDelta > 0
                                  ? 'bg-green-100 text-green-800'
                                  : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {scoreDelta > 0 ? '+' : ''}
                            {scoreDelta.toFixed(1)}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Early-Warning Factor Attribution Card */}
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-blue-600" />
              <h2 className="text-lg font-semibold text-gray-900">
                Early-Warning Factor Attribution
              </h2>
            </div>
            {risk && (
              <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 font-mono text-[11px] text-gray-600">
                {risk.run_id}
              </span>
            )}
          </div>

          {risk ? (
            <>
              <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
                {risk.flag_reason_summary}
              </p>

              <ul className="mt-4 space-y-3">
                {riskFactors.map((f) => {
                  const isPos = f.contributionScore > 0;
                  const widthPct = Math.min(
                    100,
                    Math.max(4, Math.round((Math.abs(f.contributionScore) / maxFactorMag) * 100)),
                  );
                  return (
                    <li
                      key={f.factorCode}
                      className="rounded-lg border border-gray-200 bg-gray-50/60 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-3 text-xs">
                        <span className="font-medium text-gray-800">{f.explanation}</span>
                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 font-mono font-bold tabular-nums ${
                            isPos
                              ? 'bg-red-100 text-red-800'
                              : 'bg-green-100 text-green-800'
                          }`}
                        >
                          {isPos ? '+' : ''}
                          {f.contributionScore.toFixed(2)}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-200">
                        <div
                          className={`h-full rounded-full ${
                            isPos ? 'bg-red-500' : 'bg-green-500'
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="mt-3 text-sm text-gray-500">
              No early-warning risk assessment available for this student.
            </p>
          )}
        </div>

        {/* pgvector Similar Behavioral Peers Card */}
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-blue-600" />
            <h2 className="text-lg font-semibold text-gray-900">
              pgvector Similar Behavioral Peers
            </h2>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Top 5 cosine-similar students over 6-D standardized{' '}
            <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-700">
              behavior_embedding
            </code>{' '}
            vectors (HNSW <code className="text-[11px]">&lt;=&gt;</code> operator).
          </p>

          <div className="mt-4 space-y-2.5">
            {similarPeers.map((p: Record<string, unknown>) => {
              const peerName = String(p.student_name);
              const peerNumber = String(p.student_number);
              const peerRiskScore =
                p.risk_score !== null && p.risk_score !== undefined
                  ? Number(p.risk_score)
                  : null;
              const peerFlagged = Boolean(p.is_flagged);
              const simPct = (Number(p.cosine_similarity) * 100).toFixed(1);
              const attPct = (Number(p.attendance_rate_30d) * 100).toFixed(1);
              const peerGrade =
                Number(p.grade_level) === 0 ? 'Grade K' : `Grade ${String(p.grade_level)}`;

              return (
                <Link
                  key={peerNumber}
                  href={`/students/${peerNumber}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/50 px-4 py-3 transition-colors hover:border-blue-200 hover:bg-blue-50/40"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <StudentAvatar name={peerName} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-gray-900">
                        {peerName}{' '}
                        <span className="font-mono text-xs font-normal text-gray-500">
                          ({peerNumber})
                        </span>
                      </div>
                      <div className="truncate text-xs text-gray-500">
                        {String(p.school_name)} · {peerGrade} · 30d Att {attPct}%
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-blue-700">
                      {simPct}% match
                    </span>
                    <RiskBadge
                      tier={deriveRiskTier(peerRiskScore, peerFlagged)}
                      flagged={peerFlagged}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
