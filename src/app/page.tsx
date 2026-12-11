import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  ShieldAlert,
  TerminalSquare,
  Users,
} from 'lucide-react';
import { OpenAssistantButton } from '@/components/OverviewQuickAskClient';
import { OPERATIONAL_DEFINITIONS } from '@/lib/config';
import { getDashboardSummary } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const data = await getDashboardSummary();

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Oakridge Unified School District
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            SY2025-2026 · OneRoster 1.2 Reference · Demo As-Of {data.asOfDate}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/students/STU-EDGE-001"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
          >
            <span>Inspect STU-EDGE-001</span>
            <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
          </Link>
          <OpenAssistantButton
            label="Ask AI Assistant"
            variant="primary"
            icon="sparkles"
          />
        </div>
      </header>

      {/* 5 Clean White KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fit,minmax(195px,1fr))]">
        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Total Students
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-bold tracking-tight text-gray-900">
            {data.studentCount.toLocaleString()}
          </div>
          <p className="mt-1.5 text-xs text-gray-500">
            {data.schoolCount} schools · {data.teacherCount} teachers · {data.counselorCount} counselors
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Scenario 1 At-Risk
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-bold tracking-tight text-gray-900">
            {data.scenario1Count}
          </div>
          <p className="mt-1.5 text-xs text-gray-500">
            &lt;85% 30d att &amp; ≥2 declining courses
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              ML Flagged
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
              <ShieldAlert className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-bold tracking-tight text-gray-900">
            {data.mlFlaggedCount}
          </div>
          <p className="mt-1.5 text-xs text-gray-500">
            {data.latestRiskRun
              ? `CV ROC-AUC ${data.latestRiskRun.cvRocAuc.toFixed(3)} · ${data.latestRiskRun.modelVersion}`
              : 'No risk scoring run loaded'}
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Active Sections
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Building2 className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-bold tracking-tight text-gray-900">
            {data.activeSectionCount}
          </div>
          <p className="mt-1.5 text-xs text-gray-500">Fall 2025 course offerings</p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Demo Attendance
            </span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600">
              <CalendarCheck className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-bold tracking-tight text-gray-900">
            {data.attendanceRate30dPct.toFixed(2)}%
          </div>
          <p className="mt-1.5 text-xs text-gray-500">
            30d window · 2025-10-16 to {data.asOfDate}
          </p>
        </div>
      </section>

      {/* 3 Acceptance Scenario Cards */}
      <section className="grid grid-cols-1 gap-5 sm:grid-cols-[repeat(auto-fit,minmax(290px,1fr))]">
        {/* Scenario 1 */}
        <div className="flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                Scenario 1 · Early Warning
              </span>
              <span className="whitespace-nowrap text-xs font-semibold text-gray-500">
                {data.scenario1Count} students
              </span>
            </div>
            <h2 className="mt-3 text-lg font-semibold text-gray-900">
              Attendance &lt; 85% &amp; ≥ 2 Declining Courses
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-gray-600">
              Identifies <strong className="text-gray-900">{data.scenario1Count}</strong> students
              with recent 30-day attendance below 85% and at least two active courses declining
              ≥5.0 pts, alongside explainable ML risk scoring.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-4">
            <Link
              href="/early-warning"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
            >
              <span>Open Early Warning</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <OpenAssistantButton
              label="Ask AI"
              variant="secondary"
              prompt="Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?"
              autoSend
              newChat
            />
          </div>
        </div>

        {/* Scenario 2 */}
        <div className="flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                Scenario 2 · Grade Equity
              </span>
              <span className="whitespace-nowrap font-mono text-xs font-semibold text-gray-500">
                HS-ALG2
              </span>
            </div>
            <h2 className="mt-3 text-lg font-semibold text-gray-900">
              Section Equity Adjusted for Incoming GPA
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-gray-600">
              Compares raw section grade distributions against OLS incoming-GPA expectations (
              <code className="rounded bg-gray-100 px-1 py-0.5 text-xs text-gray-800">
                REGR_SLOPE
              </code>
              /
              <code className="rounded bg-gray-100 px-1 py-0.5 text-xs text-gray-800">
                REGR_INTERCEPT
              </code>
              ) and stratified incoming GPA bands.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-4">
            <Link
              href="/sections?courseCode=HS-ALG2"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
            >
              <span>Explore Section Equity</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <OpenAssistantButton
              label="Ask AI"
              variant="secondary"
              prompt="Compare grade distributions across sections of Algebra II (HS-ALG2) after adjusting for incoming GPA."
              autoSend
              newChat
            />
          </div>
        </div>

        {/* Scenario 3 */}
        <div className="flex flex-col justify-between rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                Scenario 3 · Plain-English RAG
              </span>
              <span className="whitespace-nowrap text-xs font-semibold text-gray-500">
                {data.scenario3Count} matching
              </span>
            </div>
            <h2 className="mt-3 text-lg font-semibold text-gray-900">
              Counselor Natural-Language Querying
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-gray-600">
              Ask &ldquo;Which 10th graders missed more than five days in September but are passing
              everything?&rdquo; ({data.scenario3Count} matching students) executed strictly under
              read-only{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 text-xs text-gray-800">
                nlq_reader
              </code>
              .
            </p>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-4">
            <OpenAssistantButton
              label="Ask in AI Sidebar"
              variant="primary"
              className="px-3.5 py-2 text-xs font-semibold"
              prompt="Which 10th graders missed more than five days in September but are passing everything?"
              autoSend
              newChat
            />
            <Link
              href="/ask"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-50"
            >
              <TerminalSquare className="h-3.5 w-3.5 text-gray-500" />
              <span>SQL Workbench</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Schools Summary DataTable Card */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-blue-600" />
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Schools Summary</h2>
              <p className="text-xs text-gray-500">
                Enrollment, attendance, and early-warning counts across Oakridge Unified School
                District
              </p>
            </div>
          </div>
          <span className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-medium text-gray-600">
            {data.schools.length} active schools
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="sticky top-0 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-6 py-3">School</th>
                <th className="px-6 py-3">Org ID</th>
                <th className="px-6 py-3 text-right">Students</th>
                <th className="px-6 py-3 text-right">Sections</th>
                <th className="px-6 py-3 text-right">30-Day Att %</th>
                <th className="px-6 py-3 text-right">YTD Att %</th>
                <th className="px-6 py-3 text-right">Scenario 1</th>
                <th className="px-6 py-3 text-right">ML Flagged</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {data.schools.map((s, idx) => (
                <tr
                  key={s.orgId}
                  className={`${
                    idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                  } transition-colors hover:bg-blue-50/40`}
                >
                  <td className="px-6 py-3.5 font-semibold text-gray-900">{s.name}</td>
                  <td className="px-6 py-3.5">
                    <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 font-mono text-xs text-gray-600">
                      {s.orgId}
                    </span>
                  </td>
                  <td className="px-6 py-3.5 text-right font-medium tabular-nums text-gray-900">
                    {s.studentCount.toLocaleString()}
                  </td>
                  <td className="px-6 py-3.5 text-right tabular-nums text-gray-700">
                    {s.sectionCount}
                  </td>
                  <td className="px-6 py-3.5 text-right font-semibold tabular-nums text-gray-900">
                    {s.attendance30dPct.toFixed(2)}%
                  </td>
                  <td className="px-6 py-3.5 text-right tabular-nums text-gray-600">
                    {s.attendanceYtdPct.toFixed(2)}%
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-amber-800">
                      {s.scenario1Count}
                    </span>
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    <span className="inline-flex rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-red-800">
                      {s.mlFlaggedCount}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Locked Operational Definitions Card */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-blue-600" />
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Locked Operational Definitions
              </h2>
              <p className="text-xs text-gray-500">
                Consistent across PostgreSQL views, Early-Warning analytics, RAG/NLQ translation,
                and documentation
              </p>
            </div>
          </div>
          <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-mono text-xs font-medium text-blue-700">
            demo_as_of_date = {data.asOfDate}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {OPERATIONAL_DEFINITIONS.map((def) => (
            <div
              key={def.key}
              className="rounded-lg border border-gray-200 bg-gray-50/70 p-4 transition-colors hover:bg-gray-50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-600">
                  {def.key}
                </span>
                <span className="rounded-md border border-gray-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-gray-900">
                  {def.value}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-gray-600">{def.detail}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
