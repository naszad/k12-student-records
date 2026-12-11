import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ShieldAlert, Sparkles } from 'lucide-react';
import { getStudentProfileData } from '@/lib/queries';

export const dynamic = 'force-dynamic';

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

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            href="/early-warning"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Early Warning
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            {student.studentName}{' '}
            <span className="ml-2 font-mono text-base font-normal text-slate-500">
              ({student.studentNumber})
            </span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {student.schoolName} · {student.gradeLevel === 0 ? 'Grade K' : `Grade ${student.gradeLevel}`} · Counselor: {student.counselorName} · Enrolled: {student.enrollmentDate}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
            Prior GPA:{' '}
            <strong>
              {student.priorYearGpa !== null ? student.priorYearGpa.toFixed(2) : 'N/A'}
            </strong>{' '}
            ({student.incomingBand})
          </span>
          {risk && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                risk.is_flagged
                  ? 'bg-rose-100 text-rose-800 border border-rose-200'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              ML Risk: {(risk.risk_score * 100).toFixed(1)}% ({risk.is_flagged ? 'FLAGGED' : 'Not Flagged'})
            </span>
          )}
        </div>
      </div>

      {/* Attendance Breakdown Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Last 30 Calendar Days (2025-10-16..2025-11-14)
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {(student.attendanceRate30d * 100).toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Attended <strong>{student.attendedDays30d}</strong> / {student.instructionalDays30d} instructional days · {student.missedDays30d} missed ({student.unexcusedAbsences30d} unexcused), {student.tardies30d} tardies
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            September 2025 Absences
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {student.septMissedDays} missed day(s)
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Out of {student.septInstructionalDays} instructional days in Sept 2025
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Fall YTD Attendance (through 2025-11-14)
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {(student.attendanceRateYtd * 100).toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Attended <strong>{student.ytdAttendedDays}</strong> / {student.ytdInstructionalDays} instructional days
          </div>
        </div>
      </section>

      {/* Enrollments & Grade History */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Course Enrollments &amp; Grade History (Active &amp; Dropped)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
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
            <tbody className="divide-y divide-slate-100">
              {enrollments.map((enr: Record<string, unknown>) => (
                <tr
                  key={String(enr.enrollment_id)}
                  className={enr.status === 'dropped' ? 'bg-slate-50 text-slate-400' : ''}
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">
                      {String(enr.course_title)}
                    </div>
                    <div className="font-mono text-xs text-slate-500">
                      {String(enr.section_code)} · Pd {String(enr.period_number)}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">{String(enr.teacher_name ?? '—')}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        enr.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {String(enr.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {String(enr.begin_date)}
                    {enr.end_date ? ` → ${String(enr.end_date)}` : ''}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs">
                    {enr.mp1_score !== null ? Number(enr.mp1_score).toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs">
                    {enr.mp2_score !== null ? Number(enr.mp2_score).toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs font-semibold">
                    {enr.mp3_score !== null ? Number(enr.mp3_score).toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {enr.latest_letter ? (
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                        {String(enr.latest_letter)}
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-amber-600">
                        {enr.status === 'active' ? 'INC' : '—'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs">
                    {enr.score_delta !== null ? (
                      <span className={enr.is_declining ? 'font-bold text-rose-700' : ''}>
                        {Number(enr.score_delta) > 0 ? '+' : ''}
                        {Number(enr.score_delta).toFixed(1)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Risk Explanation + pgvector Similar Peers */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Early-Warning Risk Factor Attribution
          </h2>
          {risk ? (
            <>
              <p className="mt-1 text-xs text-slate-600">
                Run <code>{risk.run_id}</code> · {risk.flag_reason_summary}
              </p>
              <ul className="mt-4 space-y-2.5">
                {(risk.factors as Array<{
                  factorCode: string;
                  contributionScore: number;
                  explanation: string;
                }>).map((f) => (
                  <li
                    key={f.factorCode}
                    className="rounded-lg border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                  >
                    <span
                      className={`mr-2 font-mono font-bold ${
                        f.contributionScore > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {f.contributionScore > 0 ? '+' : ''}
                      {f.contributionScore.toFixed(2)}
                    </span>
                    {f.explanation}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No risk assessment available.</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Behaviorally Similar Students (pgvector Cosine Distance)
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Nearest neighbors over 6-D standardized behavioral embeddings via HNSW{' '}
            <code>&lt;=&gt;</code> operator.
          </p>
          <div className="mt-4 space-y-2.5">
            {similarPeers.map((p: Record<string, unknown>) => (
              <Link
                key={String(p.student_number)}
                href={`/students/${String(p.student_number)}`}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-4 py-2.5 text-xs hover:bg-slate-100"
              >
                <div>
                  <div className="font-semibold text-blue-700">
                    {String(p.student_name)} ({String(p.student_number)})
                  </div>
                  <div className="text-slate-500">
                    {String(p.school_name)} · Grade {String(p.grade_level)} · 30d Att{' '}
                    {(Number(p.attendance_rate_30d) * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-slate-800">
                    sim {Number(p.cosine_similarity).toFixed(3)}
                  </div>
                  <div className="text-slate-500">
                    risk {(Number(p.risk_score) * 100).toFixed(1)}%
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
