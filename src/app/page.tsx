import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  MessageSquareText,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { OPERATIONAL_DEFINITIONS, SCHOOL_YEAR_LABEL } from '@/lib/config';
import { getDashboardSummary } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const data = await getDashboardSummary();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            District Overview · {SCHOOL_YEAR_LABEL}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Counselor and administrator analytics anchored to{' '}
            <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-xs font-semibold text-slate-800">
              demo_as_of_date = {data.asOfDate}
            </code>{' '}
            across two OneRoster-modeled schools.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/students/STU-EDGE-001"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Inspect Edge Sentinel STU-EDGE-001
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Students</span>
            <Users className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data.studentCount.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.schoolCount} schools · {data.teacherCount} teachers · {data.counselorCount} counselors
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Active Sections</span>
            <Building2 className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data.activeSectionCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Fall 2025 course offerings</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>30-Day Attendance</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data.attendanceRate30dPct.toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-slate-500">Window: 2025-10-16 to {data.asOfDate}</div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-amber-700">
            <span>Scenario 1 Strict Rule</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-900">
            {data.scenario1Count}
          </div>
          <div className="mt-1 text-xs text-amber-700">
            &lt;85% 30d att &amp; ≥2 declining courses
          </div>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-rose-700">
            <span>ML Flagged At-Risk</span>
            <ShieldCheck className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-900">
            {data.mlFlaggedCount}
          </div>
          <div className="mt-1 text-xs text-rose-700">
            {data.latestRiskRun
              ? `CV ROC-AUC ${data.latestRiskRun.cvRocAuc.toFixed(3)} · ${data.latestRiskRun.modelVersion}`
              : 'No scoring run loaded'}
          </div>
        </div>
      </section>

      {/* Acceptance Scenarios Launcher */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Link
          href="/early-warning"
          className="group rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-slate-300 hover:shadow"
        >
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              Scenario 1
            </span>
            <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            Attendance &lt; 85% + ≥ 2 Declining Courses
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Identifies <strong>{data.scenario1Count}</strong> students with recent 30-day attendance below 85% and at least two active courses declining ≥5.0 points, plus explainable ML risk scoring.
          </p>
        </Link>

        <Link
          href="/sections?courseCode=HS-ALG2"
          className="group rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-slate-300 hover:shadow"
        >
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
              Scenario 2
            </span>
            <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            Section Equity Adjusted for Incoming GPA
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Compares raw grade distributions against OLS incoming-GPA expectations (
            <code className="text-xs">REGR_SLOPE</code>/<code className="text-xs">REGR_INTERCEPT</code>) and stratified incoming performance bands.
          </p>
        </Link>

        <Link
          href="/ask"
          className="group rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-slate-300 hover:shadow"
        >
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
              Scenario 3
            </span>
            <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            Plain-English Counselor NL-to-SQL
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Ask &ldquo;Which 10th graders missed more than five days in September but are passing everything?&rdquo; ({data.scenario3Count} matching students) via restricted read-only <code className="text-xs">nlq_reader</code>.
          </p>
        </Link>
      </section>

      {/* Schools Table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Schools Summary (Oakridge Unified School District)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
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
            <tbody className="divide-y divide-slate-100">
              {data.schools.map((s) => (
                <tr key={s.orgId} className="hover:bg-slate-50/70">
                  <td className="px-6 py-3.5 font-medium text-slate-900">{s.name}</td>
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-600">{s.orgId}</td>
                  <td className="px-6 py-3.5 text-right">{s.studentCount}</td>
                  <td className="px-6 py-3.5 text-right">{s.sectionCount}</td>
                  <td className="px-6 py-3.5 text-right font-medium">{s.attendance30dPct.toFixed(2)}%</td>
                  <td className="px-6 py-3.5 text-right text-slate-600">{s.attendanceYtdPct.toFixed(2)}%</td>
                  <td className="px-6 py-3.5 text-right font-semibold text-amber-700">{s.scenario1Count}</td>
                  <td className="px-6 py-3.5 text-right font-semibold text-rose-700">{s.mlFlaggedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Locked Operational Definitions */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-slate-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Explicit Operational Definitions (Consistent Across DB, Analytics, NLQ &amp; Docs)
          </h2>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {OPERATIONAL_DEFINITIONS.map((def) => (
            <div
              key={def.key}
              className="rounded-lg border border-slate-100 bg-slate-50/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {def.key}
                </span>
                <span className="rounded bg-white px-2 py-0.5 text-xs font-semibold text-slate-800 border border-slate-200">
                  {def.value}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {def.detail}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
