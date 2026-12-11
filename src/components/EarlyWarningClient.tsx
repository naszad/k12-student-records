'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { EarlyWarningRow } from '@/lib/queries';

interface Props {
  initialMode: 'scenario1' | 'ml';
  initialRows: EarlyWarningRow[];
  counts: { scenario1: number; mlFlagged: number };
}

export function EarlyWarningClient({ initialMode, initialRows, counts }: Props) {
  const [mode, setMode] = useState<'scenario1' | 'ml'>(initialMode);
  const [schoolId, setSchoolId] = useState<string>('all');
  const [gradeLevel, setGradeLevel] = useState<string>('all');
  const [rows, setRows] = useState<EarlyWarningRow[]>(initialRows);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function fetchFiltered(
    nextMode: 'scenario1' | 'ml',
    nextSchool: string,
    nextGrade: string,
  ) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        mode: nextMode,
        schoolId: nextSchool,
        gradeLevel: nextGrade,
      });
      const res = await fetch(`/api/early-warning?${qs.toString()}`);
      const data = (await res.json()) as { rows: EarlyWarningRow[] };
      setRows(data.rows);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Mode Switch & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('scenario1');
              void fetchFiltered('scenario1', schoolId, gradeLevel);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              mode === 'scenario1'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Scenario 1 Strict Rule ({counts.scenario1})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('ml');
              void fetchFiltered('ml', schoolId, gradeLevel);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              mode === 'ml'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            ML Risk Flagged ({counts.mlFlagged})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium text-slate-600">
            School
            <select
              value={schoolId}
              onChange={(e) => {
                const v = e.target.value;
                setSchoolId(v);
                void fetchFiltered(mode, v, gradeLevel);
              }}
              className="ml-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800"
            >
              <option value="all">All Schools</option>
              <option value="ORG-HS-01">Oakridge High School</option>
              <option value="ORG-K8-01">Oakridge K-8 Academy</option>
            </select>
          </label>

          <label className="text-xs font-medium text-slate-600">
            Grade
            <select
              value={gradeLevel}
              onChange={(e) => {
                const v = e.target.value;
                setGradeLevel(v);
                void fetchFiltered(mode, schoolId, v);
              }}
              className="ml-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800"
            >
              <option value="all">All Grades</option>
              <option value="0">Grade K</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                <option key={g} value={String(g)}>
                  Grade {g}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Results Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5 text-xs text-slate-600">
          <span>
            Showing <strong>{rows.length}</strong> student(s)
            {loading ? ' · Updating...' : ''}
          </span>
          <span>Click &ldquo;Why flagged?&rdquo; to inspect additive log-odds explanations</span>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">School / Gr</th>
                <th className="px-4 py-3 text-right">30d Attendance</th>
                <th className="px-4 py-3 text-right">Declining</th>
                <th className="px-4 py-3 text-right">Failing</th>
                <th className="px-4 py-3">Declining Course Deltas (Prev → Latest)</th>
                <th className="px-4 py-3 text-right">ML Risk</th>
                <th className="px-4 py-3 text-right">Explain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const isOpen = expandedId === r.studentId;
                return (
                  <Fragment key={r.studentId}>
                    <tr className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <Link
                          href={`/students/${r.studentNumber}`}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {r.studentName}
                        </Link>
                        <div className="font-mono text-xs text-slate-500">{r.studentNumber}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>{r.schoolName}</div>
                        <div className="text-slate-500">
                          {r.gradeLevel === 0 ? 'Grade K' : `Grade ${r.gradeLevel}`}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`font-semibold ${
                            r.attendanceRate30d < 0.85 ? 'text-rose-700' : 'text-slate-800'
                          }`}
                        >
                          {(r.attendanceRate30d * 100).toFixed(1)}%
                        </span>
                        <div className="text-xs text-slate-500">
                          {r.attendedDays30d}/{r.instructionalDays30d} days
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-amber-700">
                        {r.decliningCourses}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-800">
                        {r.failingCourses}
                      </td>
                      <td className="px-4 py-3 max-w-xs text-xs text-slate-600">
                        {r.decliningCourseDetails ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {r.riskScore !== null ? (
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                              r.isFlagged
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {(r.riskScore * 100).toFixed(1)}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : r.studentId)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Why flagged?
                          {isOpen ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr key={`${r.studentId}-exp`} className="bg-slate-50/90">
                        <td colSpan={8} className="px-6 py-4">
                          <div className="text-xs font-semibold text-slate-700">
                            Flag Summary: {r.flagReasonSummary ?? 'N/A'}
                          </div>
                          <ul className="mt-2 grid grid-cols-1 gap-1.5 md:grid-cols-2">
                            {r.topFactors.map((f) => (
                              <li
                                key={f.factorCode}
                                className="rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
                              >
                                <span
                                  className={`mr-1.5 font-mono font-semibold ${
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
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-8 text-center text-sm text-slate-500">
                    No students match the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
