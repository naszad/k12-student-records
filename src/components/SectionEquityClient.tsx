'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { GradeLetter } from '@/components/ui/Primitives';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
import type { SectionEquityRow, SectionStratifiedRow } from '@/lib/queries';

interface CourseOption {
  courseCode: string;
  title: string;
  sectionCount: number;
}

interface Props {
  courses: CourseOption[];
  initialCourseCode: string;
  initialSections: SectionEquityRow[];
  initialStratified: SectionStratifiedRow[];
}

interface ChartDatum {
  sectionCode: string;
  teacherName: string;
  actualMean: number;
  expectedMean: number | null;
  adjustedResidual: number | null;
  gradedStudents: number;
}

function scoreToApproxLetter(score: number): string {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartDatum }>;
}

function SectionEquityTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const d = payload[0].payload;
  const res = d.adjustedResidual;

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3 text-xs shadow-md">
      <div className="font-mono font-semibold text-gray-900">{d.sectionCode}</div>
      <div className="text-gray-500">
        {d.teacherName} · n={d.gradedStudents}
      </div>
      <div className="mt-2 space-y-1 border-t border-gray-100 pt-2">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-gray-600">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
            Actual Mean
          </span>
          <span className="font-mono font-semibold text-gray-900">
            {d.actualMean.toFixed(2)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-gray-600">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-400" />
            Expected Mean
          </span>
          <span className="font-mono font-semibold text-gray-700">
            {d.expectedMean !== null ? d.expectedMean.toFixed(2) : 'N/A'}
          </span>
        </div>
        {res !== null && (
          <div className="flex items-center justify-between gap-4 border-t border-gray-100 pt-1">
            <span className="text-gray-600">Adj. Residual</span>
            <span
              className={`font-mono font-bold ${
                res >= 1.5 ? 'text-green-700' : res <= -1.5 ? 'text-red-700' : 'text-gray-800'
              }`}
            >
              {res > 0 ? '+' : ''}
              {res.toFixed(2)} pts
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function SectionEquityClient({
  courses,
  initialCourseCode,
  initialSections,
  initialStratified,
}: Props) {
  const { openWithPrompt } = useAssistantSidebar();
  const [courseCode, setCourseCode] = useState(initialCourseCode);
  const [sections, setSections] = useState<SectionEquityRow[]>(initialSections);
  const [stratified, setStratified] = useState<SectionStratifiedRow[]>(initialStratified);
  const [loading, setLoading] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  async function selectCourse(nextCode: string) {
    setCourseCode(nextCode);
    setLoading(true);
    try {
      const res = await fetch(`/api/sections?courseCode=${encodeURIComponent(nextCode)}`);
      const data = (await res.json()) as {
        sections: SectionEquityRow[];
        stratified: SectionStratifiedRow[];
      };
      setSections(data.sections);
      setStratified(data.stratified);
    } finally {
      setLoading(false);
    }
  }

  const selectedCourse = useMemo(
    () => courses.find((c) => c.courseCode === courseCode),
    [courses, courseCode],
  );

  const chartData: ChartDatum[] = useMemo(
    () =>
      sections.map((s) => ({
        sectionCode: s.sectionCode,
        teacherName: s.teacherName,
        actualMean: Number(s.meanRawScore.toFixed(2)),
        expectedMean:
          s.expectedMeanScore !== null ? Number(s.expectedMeanScore.toFixed(2)) : null,
        adjustedResidual: s.adjustedResidual,
        gradedStudents: s.gradedStudents,
      })),
    [sections],
  );

  const yDomain: [number, number] = useMemo(() => {
    const vals: number[] = [];
    for (const d of chartData) {
      vals.push(d.actualMean);
      if (d.expectedMean !== null) vals.push(d.expectedMean);
    }
    if (vals.length === 0) return [50, 100];
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const lower = Math.max(0, Math.floor((minVal - 6) / 5) * 5);
    const upper = Math.min(100, Math.ceil((maxVal + 4) / 5) * 5);
    return [lower, Math.max(lower + 10, upper)];
  }, [chartData]);

  const residualSummary = useMemo(() => {
    const withRes = sections.filter((s) => s.adjustedResidual !== null);
    if (withRes.length === 0) return null;
    const sorted = [...withRes].sort(
      (a, b) => (b.adjustedResidual ?? 0) - (a.adjustedResidual ?? 0),
    );
    const highest = sorted[0];
    const lowest = sorted[sorted.length - 1];
    const spread =
      (highest.adjustedResidual ?? 0) - (lowest.adjustedResidual ?? 0);
    return { highest, lowest, spread };
  }, [sections]);

  // Group stratified rows by section_code
  const bandsBySection = useMemo(() => {
    const map = new Map<string, Record<string, SectionStratifiedRow>>();
    for (const r of stratified) {
      const rec = map.get(r.sectionCode) ?? {};
      rec[r.incomingBand] = r;
      map.set(r.sectionCode, rec);
    }
    return map;
  }, [stratified]);

  function askAboutCourse() {
    const label = selectedCourse
      ? `${courseCode} (${selectedCourse.title})`
      : courseCode;
    openWithPrompt(
      `Compare grade distributions and OLS incoming-GPA adjusted residuals across sections of ${label}. Highlight which sections score highest or lowest relative to expectations.`,
      { autoSend: true, newChat: true },
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Section Grade Equity
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Evaluates section grade distributions after accounting for incoming student prior-year
            GPA via course-level OLS regression and stratified incoming GPA bands.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select multi-section course"
            value={courseCode}
            onChange={(e) => void selectCourse(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-medium text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {courses.map((c) => (
              <option key={c.courseCode} value={c.courseCode}>
                {c.courseCode} — {c.title} ({c.sectionCount} sections)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={askAboutCourse}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
          >
            <Sparkles className="h-4 w-4" />
            <span>Ask AI about this Course</span>
          </button>
        </div>
      </header>

      {/* Recharts Actual Mean vs Expected Mean Chart + Residual Insight Callout */}
      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <BarChart3 className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Actual Mean vs. OLS Expected Mean ({courseCode})
              </h2>
              <p className="text-xs text-gray-500">
                Expected score predicted from each section&apos;s incoming prior-year GPA
                {loading ? ' · Refreshing metrics...' : ''}
              </p>
            </div>
          </div>

          {residualSummary && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 py-1.5 text-green-800">
                <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Highest:{' '}
                  <strong className="font-mono">{residualSummary.highest.sectionCode}</strong> (
                  {(residualSummary.highest.adjustedResidual ?? 0) > 0 ? '+' : ''}
                  {(residualSummary.highest.adjustedResidual ?? 0).toFixed(2)} pts)
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-red-800">
                <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Lowest:{' '}
                  <strong className="font-mono">{residualSummary.lowest.sectionCode}</strong> (
                  {(residualSummary.lowest.adjustedResidual ?? 0) > 0 ? '+' : ''}
                  {(residualSummary.lowest.adjustedResidual ?? 0).toFixed(2)} pts)
                </span>
              </div>
              <div className="inline-flex items-center rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 font-medium text-gray-700">
                Spread: <strong className="ml-1 font-mono">{residualSummary.spread.toFixed(2)} pts</strong>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 h-72 w-full">
          {mounted && chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 12, right: 16, left: 0, bottom: 8 }}
                barGap={4}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                <XAxis
                  dataKey="sectionCode"
                  tick={{ fill: '#4b5563', fontSize: 12 }}
                  axisLine={{ stroke: '#d1d5db' }}
                  tickLine={false}
                />
                <YAxis
                  domain={yDomain}
                  tick={{ fill: '#4b5563', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                />
                <Tooltip content={<SectionEquityTooltip />} cursor={{ fill: '#eff6ff', opacity: 0.6 }} />
                <Legend
                  wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                  iconType="square"
                />
                <Bar
                  dataKey="actualMean"
                  name="Actual Mean"
                  fill="#3b82f6"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                />
                <Bar
                  dataKey="expectedMean"
                  name="Expected Mean (OLS)"
                  fill="#94a3b8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-xs text-gray-500">
              {chartData.length === 0
                ? 'No section metrics available for this course.'
                : 'Rendering section comparison chart...'}
            </div>
          )}
        </div>
      </section>

      {/* (a) OLS Section Distributions DataTable Card */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              OLS Section Grade Distributions ({courseCode})
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Ordered by Adjusted Residual (actual mean minus expected score given section incoming
              prior-year GPA).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-green-500" /> A
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" /> B
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-yellow-400" /> C
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-orange-500" /> D
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-500" /> F
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-4 py-3">Section</th>
                <th className="px-4 py-3">Teacher</th>
                <th className="px-4 py-3 text-right">N</th>
                <th className="px-4 py-3 text-right">Prior GPA</th>
                <th className="px-4 py-3 text-right">Expected Mean</th>
                <th className="px-4 py-3 text-right">Actual Mean</th>
                <th className="px-4 py-3 text-right">Adjusted Residual</th>
                <th className="px-4 py-3 text-right">Pass %</th>
                <th className="px-4 py-3">A / B / C / D / F Distribution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {sections.map((s, idx) => {
                const total = Math.max(1, s.gradedStudents);
                const resVal = s.adjustedResidual ?? 0;
                return (
                  <tr
                    key={s.sectionId}
                    className={`${
                      idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                    } transition-colors hover:bg-blue-50/40`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-gray-900">
                        {s.sectionCode}
                      </div>
                      <div className="text-xs text-gray-500">
                        {s.schoolName} · Pd {s.periodNumber}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-800">{s.teacherName}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                      {s.gradedStudents}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-gray-700">
                      {s.meanIncomingGpa !== null ? s.meanIncomingGpa.toFixed(3) : 'N/A'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                      {s.expectedMeanScore !== null ? s.expectedMeanScore.toFixed(2) : 'N/A'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-semibold tabular-nums text-gray-900">
                        {s.meanRawScore.toFixed(2)}
                      </div>
                      <div className="text-[11px] tabular-nums text-gray-500">
                        med {s.medianScore.toFixed(1)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {s.adjustedResidual !== null ? (
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                            resVal >= 1.5
                              ? 'border-green-200 bg-green-100 text-green-800'
                              : resVal <= -1.5
                                ? 'border-red-200 bg-red-100 text-red-800'
                                : 'border-gray-200 bg-gray-100 text-gray-700'
                          }`}
                        >
                          {resVal > 0 ? '+' : ''}
                          {resVal.toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">N/A</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums text-gray-800">
                      {s.passRatePct.toFixed(1)}%
                    </td>
                    <td className="min-w-[200px] px-4 py-3">
                      <div className="flex h-3 w-full overflow-hidden rounded-full bg-gray-100">
                        <div
                          style={{ width: `${(s.countA / total) * 100}%` }}
                          className="bg-green-500"
                          title={`A: ${s.countA}`}
                        />
                        <div
                          style={{ width: `${(s.countB / total) * 100}%` }}
                          className="bg-blue-500"
                          title={`B: ${s.countB}`}
                        />
                        <div
                          style={{ width: `${(s.countC / total) * 100}%` }}
                          className="bg-yellow-400"
                          title={`C: ${s.countC}`}
                        />
                        <div
                          style={{ width: `${(s.countD / total) * 100}%` }}
                          className="bg-orange-500"
                          title={`D: ${s.countD}`}
                        />
                        <div
                          style={{ width: `${(s.countF / total) * 100}%` }}
                          className="bg-red-500"
                          title={`F: ${s.countF}`}
                        />
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-gray-500">
                        {s.countA} / {s.countB} / {s.countC} / {s.countD} / {s.countF}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* (b) Stratified Incoming GPA Bands DataTable Card */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">
            Stratified Incoming GPA Bands
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Compares mean MP3 scores inside identical incoming prior-year GPA tiers: Low
            (&lt;2.50), Medium (2.50–3.29), and High (≥3.30).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-6 py-3">Section</th>
                <th className="px-6 py-3">Low Band (&lt;2.50 GPA)</th>
                <th className="px-6 py-3">Medium Band (2.50–3.29)</th>
                <th className="px-6 py-3">High Band (≥3.30 GPA)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {sections.map((s, idx) => {
                const bands = bandsBySection.get(s.sectionCode) ?? {};
                const renderCell = (band: string) => {
                  const b = bands[band];
                  if (!b) return <span className="text-gray-400">—</span>;
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <GradeLetter
                        letter={scoreToApproxLetter(b.meanScore)}
                        score={b.meanScore}
                      />
                      <span className="font-semibold tabular-nums text-gray-900">
                        {b.meanScore.toFixed(1)}
                      </span>
                      <span className="text-xs text-gray-500">
                        (n={b.studentCount}, {b.passRatePct.toFixed(0)}% pass)
                      </span>
                    </div>
                  );
                };
                return (
                  <tr
                    key={`${s.sectionId}-strat`}
                    className={`${
                      idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                    } transition-colors hover:bg-blue-50/40`}
                  >
                    <td className="px-6 py-3.5">
                      <div className="font-mono text-xs font-semibold text-gray-900">
                        {s.sectionCode}
                      </div>
                      <div className="text-xs text-gray-500">{s.teacherName}</div>
                    </td>
                    <td className="px-6 py-3.5">{renderCell('Low')}</td>
                    <td className="px-6 py-3.5">{renderCell('Medium')}</td>
                    <td className="px-6 py-3.5">{renderCell('High')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
