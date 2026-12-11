'use client';

import { useState } from 'react';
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

export function SectionEquityClient({
  courses,
  initialCourseCode,
  initialSections,
  initialStratified,
}: Props) {
  const [courseCode, setCourseCode] = useState(initialCourseCode);
  const [sections, setSections] = useState<SectionEquityRow[]>(initialSections);
  const [stratified, setStratified] = useState<SectionStratifiedRow[]>(initialStratified);
  const [loading, setLoading] = useState(false);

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

  // Group stratified rows by section_code
  const bandsBySection = new Map<string, Record<string, SectionStratifiedRow>>();
  for (const r of stratified) {
    const rec = bandsBySection.get(r.sectionCode) ?? {};
    rec[r.incomingBand] = r;
    bandsBySection.set(r.sectionCode, rec);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-medium text-slate-700">
            Select Multi-Section Course
            <select
              value={courseCode}
              onChange={(e) => void selectCourse(e.target.value)}
              className="ml-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
            >
              {courses.map((c) => (
                <option key={c.courseCode} value={c.courseCode}>
                  {c.courseCode} — {c.title} ({c.sectionCount} sections)
                </option>
              ))}
            </select>
          </label>
          {loading && <span className="text-xs text-slate-500">Loading course metrics...</span>}
        </div>

        <div className="text-xs text-slate-500">
          Ordered by <strong>OLS Adjusted Residual</strong> (raw mean minus expected score given section mean incoming GPA)
        </div>
      </div>

      {/* Main OLS + Distribution Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Section Grade Distributions &amp; Incoming-GPA Adjustment ({courseCode})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Positive residuals (+pts) indicate sections scoring higher than predicted from students&apos; incoming prior-year GPA; negative residuals (-pts) indicate stricter grading or lower adjusted performance.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Section</th>
                <th className="px-4 py-3">Teacher</th>
                <th className="px-4 py-3 text-right">N</th>
                <th className="px-4 py-3 text-right">Raw Mean</th>
                <th className="px-4 py-3 text-right">Median</th>
                <th className="px-4 py-3 text-right">Mean Prior GPA</th>
                <th className="px-4 py-3 text-right">Expected Mean</th>
                <th className="px-4 py-3 text-right">Adj. Residual</th>
                <th className="px-4 py-3 text-right">Pass %</th>
                <th className="px-4 py-3">A / B / C / D / F Distribution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sections.map((s) => {
                const total = Math.max(1, s.gradedStudents);
                const resVal = s.adjustedResidual ?? 0;
                return (
                  <tr key={s.sectionId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-slate-900">
                        {s.sectionCode}
                      </div>
                      <div className="text-xs text-slate-500">
                        {s.schoolName} · Pd {s.periodNumber}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{s.teacherName}</td>
                    <td className="px-4 py-3 text-right">{s.gradedStudents}</td>
                    <td className="px-4 py-3 text-right font-medium">{s.meanRawScore.toFixed(2)}</td>
                    <td className="px-4 py-3 text-right text-slate-600">{s.medianScore.toFixed(2)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs">
                      {s.meanIncomingGpa !== null ? s.meanIncomingGpa.toFixed(3) : 'N/A'}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600">
                      {s.expectedMeanScore !== null ? s.expectedMeanScore.toFixed(2) : 'N/A'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {s.adjustedResidual !== null ? (
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            resVal >= 1.5
                              ? 'bg-emerald-100 text-emerald-800'
                              : resVal <= -1.5
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {resVal > 0 ? '+' : ''}
                          {resVal.toFixed(2)}
                        </span>
                      ) : (
                        'N/A'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-medium">{s.passRatePct.toFixed(1)}%</td>
                    <td className="px-4 py-3 min-w-[200px]">
                      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                        <div style={{ width: `${(s.countA / total) * 100}%` }} className="bg-emerald-500" title={`A: ${s.countA}`} />
                        <div style={{ width: `${(s.countB / total) * 100}%` }} className="bg-blue-500" title={`B: ${s.countB}`} />
                        <div style={{ width: `${(s.countC / total) * 100}%` }} className="bg-amber-400" title={`C: ${s.countC}`} />
                        <div style={{ width: `${(s.countD / total) * 100}%` }} className="bg-orange-500" title={`D: ${s.countD}`} />
                        <div style={{ width: `${(s.countF / total) * 100}%` }} className="bg-rose-600" title={`F: ${s.countF}`} />
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500">
                        {s.countA} / {s.countB} / {s.countC} / {s.countD} / {s.countF}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stratified Band Comparison */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Stratified Comparison Within Incoming Performance Bands
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Compares mean MP3 scores inside identical incoming GPA tiers: Low (&lt;2.50), Medium (2.50–3.29), High (≥3.30).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-3">Section</th>
                <th className="px-6 py-3">Low Band (&lt;2.50 GPA)</th>
                <th className="px-6 py-3">Medium Band (2.50–3.29)</th>
                <th className="px-6 py-3">High Band (≥3.30 GPA)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sections.map((s) => {
                const bands = bandsBySection.get(s.sectionCode) ?? {};
                const renderCell = (band: string) => {
                  const b = bands[band];
                  if (!b) return <span className="text-slate-400">—</span>;
                  return (
                    <span>
                      <strong>{b.meanScore.toFixed(1)}</strong>{' '}
                      <span className="text-xs text-slate-500">
                        (n={b.studentCount}, {b.passRatePct.toFixed(0)}% pass)
                      </span>
                    </span>
                  );
                };
                return (
                  <tr key={`${s.sectionId}-strat`} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 font-mono text-xs font-semibold text-slate-900">
                      {s.sectionCode}
                    </td>
                    <td className="px-6 py-3">{renderCell('Low')}</td>
                    <td className="px-6 py-3">{renderCell('Medium')}</td>
                    <td className="px-6 py-3">{renderCell('High')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
