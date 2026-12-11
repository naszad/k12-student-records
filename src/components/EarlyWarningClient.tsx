'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronUp,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { FilterPill, RiskBadge, StudentAvatar } from '@/components/ui/Primitives';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
import type { EarlyWarningRow } from '@/lib/queries';

interface Props {
  initialMode: 'scenario1' | 'ml';
  initialRows: EarlyWarningRow[];
  counts: { scenario1: number; mlFlagged: number };
}

const SCHOOL_LABELS: Record<string, string> = {
  'ORG-HS-01': 'Oakridge High School',
  'ORG-K8-01': 'Oakridge K-8 Academy',
};

function deriveRiskTier(riskScore: number | null, isFlagged: boolean): string | null {
  if (isFlagged) return 'Flagged';
  if (riskScore === null) return null;
  if (riskScore >= 0.5) return 'High Risk';
  if (riskScore >= 0.25) return 'Watch';
  return 'On-Track';
}

export function EarlyWarningClient({ initialMode, initialRows, counts }: Props) {
  const { openWithPrompt } = useAssistantSidebar();
  const [mode, setMode] = useState<'scenario1' | 'ml'>(initialMode);
  const [schoolId, setSchoolId] = useState<string>('all');
  const [gradeLevel, setGradeLevel] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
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
      setExpandedId(null);
    } finally {
      setLoading(false);
    }
  }

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.studentName.toLowerCase().includes(q) ||
        r.studentNumber.toLowerCase().includes(q) ||
        r.schoolName.toLowerCase().includes(q) ||
        (r.decliningCourseDetails?.toLowerCase().includes(q) ?? false),
    );
  }, [rows, searchQuery]);

  const hasActiveFilters =
    schoolId !== 'all' || gradeLevel !== 'all' || searchQuery.trim().length > 0;

  function clearAllFilters() {
    setSearchQuery('');
    if (schoolId !== 'all' || gradeLevel !== 'all') {
      setSchoolId('all');
      setGradeLevel('all');
      void fetchFiltered(mode, 'all', 'all');
    }
  }

  function askAboutCohort() {
    const scopeParts: string[] = [];
    if (schoolId !== 'all') {
      scopeParts.push(SCHOOL_LABELS[schoolId] ?? schoolId);
    }
    if (gradeLevel !== 'all') {
      scopeParts.push(gradeLevel === '0' ? 'Grade K' : `Grade ${gradeLevel}`);
    }
    const scopeText = scopeParts.length > 0 ? ` in ${scopeParts.join(', ')}` : '';
    const prompt =
      mode === 'scenario1'
        ? `Which students have attendance below 85% over the last 30 days and declining grades in at least two courses${scopeText}?`
        : `Show flagged at-risk students${scopeText}`;
    openWithPrompt(prompt, { autoSend: true, newChat: true });
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Early-Warning Analytics
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Strict SQL definition (&lt;85.0% 30d attendance &amp; ≥2 declining active courses)
            alongside longitudinal logistic regression risk scoring and additive log-odds
            explanations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Clean Blue Segmented Toggle */}
          <div
            role="tablist"
            aria-label="Early warning cohort mode"
            className="inline-flex rounded-lg border border-gray-200 bg-white p-1 shadow-sm"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'scenario1'}
              onClick={() => {
                setMode('scenario1');
                void fetchFiltered('scenario1', schoolId, gradeLevel);
              }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'scenario1'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              Scenario 1 · Attendance &lt;85% &amp; ≥2 Declining ({counts.scenario1})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'ml'}
              onClick={() => {
                setMode('ml');
                void fetchFiltered('ml', schoolId, gradeLevel);
              }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'ml'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              ML Flagged · Logistic Regression ({counts.mlFlagged})
            </button>
          </div>

          <button
            type="button"
            onClick={askAboutCohort}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
          >
            <Sparkles className="h-4 w-4" />
            <span>Ask AI about Cohort</span>
          </button>
        </div>
      </header>

      {/* EntryPoint-Style DataTable Card */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {/* Toolbar */}
        <div className="space-y-3 border-b border-gray-200 bg-gray-50 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Search Input */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student or course..."
                  className="w-60 rounded-lg border border-gray-300 bg-white py-1.5 pl-9 pr-8 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* School Selector */}
              <select
                aria-label="Filter by school"
                value={schoolId}
                onChange={(e) => {
                  const v = e.target.value;
                  setSchoolId(v);
                  void fetchFiltered(mode, v, gradeLevel);
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="all">All Schools</option>
                <option value="ORG-HS-01">Oakridge High School</option>
                <option value="ORG-K8-01">Oakridge K-8 Academy</option>
              </select>

              {/* Grade Selector */}
              <select
                aria-label="Filter by grade"
                value={gradeLevel}
                onChange={(e) => {
                  const v = e.target.value;
                  setGradeLevel(v);
                  void fetchFiltered(mode, schoolId, v);
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="all">All Grades</option>
                <option value="0">Grade K</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                  <option key={g} value={String(g)}>
                    Grade {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-xs text-gray-600">
              <span className="rounded-full border border-gray-200 bg-white px-2.5 py-1 font-medium">
                Showing <strong className="text-gray-900">{visibleRows.length}</strong>
                {visibleRows.length !== rows.length ? ` of ${rows.length}` : ''} student(s)
                {loading ? ' · Updating...' : ''}
              </span>
            </div>
          </div>

          {/* Active Filter Pills Row */}
          {hasActiveFilters && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="text-xs font-medium text-gray-500">Active filters:</span>
              {schoolId !== 'all' && (
                <FilterPill
                  label="School"
                  value={SCHOOL_LABELS[schoolId] ?? schoolId}
                  onRemove={() => {
                    setSchoolId('all');
                    void fetchFiltered(mode, 'all', gradeLevel);
                  }}
                />
              )}
              {gradeLevel !== 'all' && (
                <FilterPill
                  label="Grade"
                  value={gradeLevel === '0' ? 'Grade K' : `Grade ${gradeLevel}`}
                  onRemove={() => {
                    setGradeLevel('all');
                    void fetchFiltered(mode, schoolId, 'all');
                  }}
                />
              )}
              {searchQuery.trim() && (
                <FilterPill
                  label="Search"
                  value={searchQuery.trim()}
                  onRemove={() => setSearchQuery('')}
                />
              )}
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200/70 hover:text-gray-900"
              >
                <X className="h-3 w-3" />
                <span>Clear all</span>
              </button>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">School / Grade</th>
                <th className="px-4 py-3">30d Attendance</th>
                <th className="px-4 py-3">Declining Courses</th>
                <th className="px-4 py-3">ML Risk</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {visibleRows.map((r, idx) => {
                const isOpen = expandedId === r.studentId;
                const attPct = r.attendanceRate30d * 100;
                const attBarColor =
                  attPct < 85
                    ? 'bg-red-500'
                    : attPct < 90
                      ? 'bg-amber-500'
                      : 'bg-green-500';
                const maxContrib = Math.max(
                  0.01,
                  ...r.topFactors.map((f) => Math.abs(f.contributionScore)),
                );

                return (
                  <Fragment key={r.studentId}>
                    <tr
                      className={`${
                        idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                      } transition-colors hover:bg-blue-50/40`}
                    >
                      {/* Student Avatar + Name */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <StudentAvatar name={r.studentName} size="sm" />
                          <div className="min-w-0">
                            <Link
                              href={`/students/${r.studentNumber}`}
                              className="font-semibold text-gray-900 transition-colors hover:text-blue-600 hover:underline"
                            >
                              {r.studentName}
                            </Link>
                            <div className="font-mono text-xs text-gray-500">
                              {r.studentNumber}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* School & Grade */}
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium text-gray-800">{r.schoolName}</div>
                        <div className="text-xs text-gray-500">
                          {r.gradeLevel === 0 ? 'Grade K' : `Grade ${r.gradeLevel}`}
                        </div>
                      </td>

                      {/* 30d Attendance with Bar */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-semibold tabular-nums ${
                              attPct < 85 ? 'text-red-700' : 'text-gray-900'
                            }`}
                          >
                            {attPct.toFixed(1)}%
                          </span>
                          <span className="text-xs text-gray-500">
                            ({r.attendedDays30d}/{r.instructionalDays30d}d)
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-gray-200">
                          <div
                            className={`h-full rounded-full ${attBarColor}`}
                            style={{ width: `${Math.min(100, Math.max(0, attPct))}%` }}
                          />
                        </div>
                      </td>

                      {/* Declining & Failing Count + Details */}
                      <td className="px-4 py-3 max-w-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                            {r.decliningCourses} declining
                          </span>
                          {r.failingCourses > 0 && (
                            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                              {r.failingCourses} failing
                            </span>
                          )}
                        </div>
                        {r.decliningCourseDetails && (
                          <div
                            className="mt-1 truncate text-xs text-gray-500"
                            title={r.decliningCourseDetails}
                          >
                            {r.decliningCourseDetails}
                          </div>
                        )}
                      </td>

                      {/* RiskBadge + Risk Score */}
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <RiskBadge
                            tier={deriveRiskTier(r.riskScore, r.isFlagged)}
                            flagged={r.isFlagged}
                          />
                          {r.riskScore !== null && (
                            <span className="font-mono text-xs font-semibold tabular-nums text-gray-700">
                              {(r.riskScore * 100).toFixed(1)}%
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : r.studentId)}
                            className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
                          >
                            <span>Why flagged?</span>
                            {isOpen ? (
                              <ChevronUp className="h-3.5 w-3.5 text-gray-500" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 text-gray-500" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              openWithPrompt(
                                `Explain why ${r.studentName} (${r.studentNumber}) is flagged and find their most similar students.`,
                                { autoSend: true },
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>Ask AI</span>
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isOpen && (
                      <tr key={`${r.studentId}-exp`} className="bg-blue-50/30">
                        <td colSpan={6} className="border-t border-blue-100 px-6 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                                Additive Log-Odds Factor Breakdown
                              </div>
                              <p className="mt-0.5 text-sm font-medium text-gray-900">
                                {r.flagReasonSummary ?? 'No ML flag summary available.'}
                              </p>
                              {r.decliningCourseDetails && (
                                <p className="mt-1 text-xs text-gray-600">
                                  <strong className="text-gray-700">Declining courses:</strong>{' '}
                                  {r.decliningCourseDetails}
                                </p>
                              )}
                            </div>
                            <Link
                              href={`/students/${r.studentNumber}`}
                              className="text-xs font-semibold text-blue-600 hover:underline"
                            >
                              Open Student 360 →
                            </Link>
                          </div>

                          {r.topFactors.length > 0 && (
                            <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                              {r.topFactors.map((f) => {
                                const isPos = f.contributionScore > 0;
                                const pctWidth = Math.min(
                                  100,
                                  Math.round((Math.abs(f.contributionScore) / maxContrib) * 100),
                                );
                                return (
                                  <li
                                    key={f.factorCode}
                                    className="rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium text-gray-800">
                                        {f.explanation}
                                      </span>
                                      <span
                                        className={`shrink-0 font-mono font-bold tabular-nums ${
                                          isPos ? 'text-red-700' : 'text-green-700'
                                        }`}
                                      >
                                        {isPos ? '+' : ''}
                                        {f.contributionScore.toFixed(2)}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                                      <div
                                        className={`h-full rounded-full ${
                                          isPos ? 'bg-red-500' : 'bg-green-500'
                                        }`}
                                        style={{ width: `${pctWidth}%` }}
                                      />
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-500">
                    No students match the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
