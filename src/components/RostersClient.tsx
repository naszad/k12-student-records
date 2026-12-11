'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Search, Sparkles, Users, X } from 'lucide-react';
import {
  FilterPill,
  GradeLetter,
  RiskBadge,
  StudentAvatar,
} from '@/components/ui/Primitives';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
import type { TeacherSectionRoster } from '@/lib/queries';

interface TeacherOption {
  userId: string;
  name: string;
  schoolName: string;
  department: string;
  sectionCount: number;
}

interface Props {
  teachers: TeacherOption[];
  initialTeacherId: string;
  initialSections: TeacherSectionRoster[];
}

function deriveRosterRisk(st: TeacherSectionRoster['students'][number]): {
  tier: string;
  flagged: boolean;
} {
  const lowAtt = st.attendanceRate30d !== null && st.attendanceRate30d < 0.85;
  const failing = st.latestLetter === 'F' || (st.latestScore !== null && st.latestScore < 60);
  if (failing || (lowAtt && st.isDeclining)) {
    return { tier: 'At-Risk', flagged: true };
  }
  if (st.isDeclining || lowAtt || st.latestLetter === 'D' || st.latestLetter === null) {
    return { tier: 'Watch', flagged: false };
  }
  return { tier: 'On-Track', flagged: false };
}

export function RostersClient({
  teachers,
  initialTeacherId,
  initialSections,
}: Props) {
  const { openWithPrompt } = useAssistantSidebar();
  const [teacherId, setTeacherId] = useState(initialTeacherId);
  const [sections, setSections] = useState<TeacherSectionRoster[]>(initialSections);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);

  async function selectTeacher(nextId: string) {
    setTeacherId(nextId);
    setLoading(true);
    try {
      const res = await fetch(`/api/rosters?teacherId=${encodeURIComponent(nextId)}`);
      const data = (await res.json()) as { sections: TeacherSectionRoster[] };
      setSections(data.sections);
    } finally {
      setLoading(false);
    }
  }

  const selectedTeacher = useMemo(
    () => teachers.find((t) => t.userId === teacherId),
    [teachers, teacherId],
  );

  const summaryStats = useMemo(() => {
    let totalEnrollments = 0;
    let decliningCount = 0;
    let lowAttCount = 0;
    let scoreSum = 0;
    let scoredCount = 0;

    for (const sec of sections) {
      for (const st of sec.students) {
        totalEnrollments += 1;
        if (st.isDeclining) decliningCount += 1;
        if (st.attendanceRate30d !== null && st.attendanceRate30d < 0.85) lowAttCount += 1;
        if (st.latestScore !== null) {
          scoreSum += st.latestScore;
          scoredCount += 1;
        }
      }
    }

    return {
      sectionCount: sections.length,
      totalEnrollments,
      decliningCount,
      lowAttCount,
      avgScore: scoredCount > 0 ? scoreSum / scoredCount : null,
    };
  }, [sections]);

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections.map((sec) => ({
      ...sec,
      students: sec.students.filter(
        (st) =>
          st.studentName.toLowerCase().includes(q) ||
          st.studentNumber.toLowerCase().includes(q),
      ),
    }));
  }, [sections, searchQuery]);

  function askAboutTeacherRoster() {
    const name = selectedTeacher?.name ?? 'this teacher';
    const sectionCodes = sections.map((s) => s.sectionCode).join(', ');
    openWithPrompt(
      `Which students have attendance below 85% over the last 30 days and declining grades in at least two courses? (Reviewing rosters for ${name}: ${sectionCodes})`,
      { autoSend: true, newChat: true },
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Teacher Portal
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Active OneRoster section rosters with MP1–MP3 longitudinal grades, SQL-derived letter
            grades, score deltas, and 30-day attendance.
          </p>
        </div>

        <button
          type="button"
          onClick={askAboutTeacherRoster}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
        >
          <Sparkles className="h-4 w-4" />
          <span>Ask AI about Roster</span>
        </button>
      </header>

      {/* EntryPoint-Style Teacher Selector & KPI Toolbar Card */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 bg-gray-50 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold uppercase tracking-wider text-gray-600">
              Teacher
            </label>
            <select
              aria-label="Select teacher"
              value={teacherId}
              onChange={(e) => void selectTeacher(e.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {teachers.map((t) => (
                <option key={t.userId} value={t.userId}>
                  {t.name} — {t.schoolName} ({t.department}, {t.sectionCount} sections)
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter student..."
                className="w-48 rounded-lg border border-gray-300 bg-white py-1.5 pl-9 pr-7 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear filter"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {loading && <span className="text-xs text-gray-500">Loading rosters...</span>}
          </div>

          {searchQuery.trim() && (
            <FilterPill
              label="Student"
              value={searchQuery.trim()}
              onRemove={() => setSearchQuery('')}
            />
          )}
        </div>

        {/* Section Summary KPI Pills */}
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-medium text-gray-700">
            <BookOpen className="h-3.5 w-3.5 text-blue-600" />
            <span>
              <strong className="text-gray-900">{summaryStats.sectionCount}</strong> Sections
            </span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-medium text-gray-700">
            <Users className="h-3.5 w-3.5 text-blue-600" />
            <span>
              <strong className="text-gray-900">{summaryStats.totalEnrollments}</strong> Active
              Roster Seats
            </span>
          </div>
          {summaryStats.avgScore !== null && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
              <span>Mean Latest Score:</span>
              <span className="font-mono">{summaryStats.avgScore.toFixed(1)}</span>
            </div>
          )}
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
            <span>Declining (≤ -5 pts):</span>
            <span className="font-mono">{summaryStats.decliningCount}</span>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-800">
            <span>30d Att &lt;85%:</span>
            <span className="font-mono">{summaryStats.lowAttCount}</span>
          </div>
        </div>
      </section>

      {/* Per-Section DataTable Cards */}
      {filteredSections.map((sec) => {
        const secScores = sec.students
          .map((s) => s.latestScore)
          .filter((v): v is number => v !== null);
        const secMean =
          secScores.length > 0
            ? secScores.reduce((acc, v) => acc + v, 0) / secScores.length
            : null;
        const secDeclining = sec.students.filter((s) => s.isDeclining).length;

        return (
          <section
            key={sec.sectionId}
            className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-gray-50 px-6 py-3.5">
              <div>
                <h2 className="text-base font-semibold text-gray-900">
                  <span className="font-mono text-blue-700">{sec.sectionCode}</span> ·{' '}
                  {sec.courseTitle}
                </h2>
                <p className="mt-0.5 text-xs text-gray-500">
                  {sec.schoolName} · Period {sec.periodNumber} · Room {sec.room}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-gray-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-gray-700">
                  {sec.students.length} students
                </span>
                {secMean !== null && (
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-blue-700">
                    Avg {secMean.toFixed(1)}
                  </span>
                )}
                {secDeclining > 0 && (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                    {secDeclining} declining
                  </span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
                  <tr>
                    <th className="px-4 py-2.5">Student</th>
                    <th className="px-4 py-2.5 text-right">Grade</th>
                    <th className="px-4 py-2.5 text-right">MP1</th>
                    <th className="px-4 py-2.5 text-right">MP2</th>
                    <th className="px-4 py-2.5 text-right">MP3</th>
                    <th className="px-4 py-2.5 text-center">Letter</th>
                    <th className="px-4 py-2.5 text-right">Delta</th>
                    <th className="px-4 py-2.5 text-right">30d Att</th>
                    <th className="px-4 py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {sec.students.map((st, idx) => {
                    const risk = deriveRosterRisk(st);
                    const attPct =
                      st.attendanceRate30d !== null ? st.attendanceRate30d * 100 : null;

                    return (
                      <tr
                        key={st.studentId}
                        className={`${
                          idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                        } transition-colors hover:bg-blue-50/40`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <StudentAvatar name={st.studentName} size="sm" />
                            <div>
                              <Link
                                href={`/students/${st.studentNumber}`}
                                className="font-semibold text-gray-900 transition-colors hover:text-blue-600 hover:underline"
                              >
                                {st.studentName}
                              </Link>
                              <div className="font-mono text-xs text-gray-500">
                                {st.studentNumber}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right text-gray-600">
                          {st.gradeLevel === 0 ? 'K' : st.gradeLevel}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-gray-600">
                          {st.mp1Score !== null ? st.mp1Score.toFixed(1) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-gray-600">
                          {st.mp2Score !== null ? st.mp2Score.toFixed(1) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-gray-900">
                          {st.mp3Score !== null ? st.mp3Score.toFixed(1) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          {st.latestLetter ? (
                            <GradeLetter letter={st.latestLetter} score={st.latestScore} />
                          ) : (
                            <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                              INC
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {st.scoreDelta !== null ? (
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                                st.isDeclining
                                  ? 'bg-red-100 text-red-800'
                                  : st.scoreDelta > 0
                                    ? 'bg-green-100 text-green-800'
                                    : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {st.scoreDelta > 0 ? '+' : ''}
                              {st.scoreDelta.toFixed(1)}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {attPct !== null ? (
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                attPct < 85 ? 'text-red-700' : 'text-gray-800'
                              }`}
                            >
                              {attPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <RiskBadge tier={risk.tier} flagged={risk.flagged} />
                        </td>
                      </tr>
                    );
                  })}

                  {sec.students.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-6 py-6 text-center text-xs text-gray-500">
                        No students in this section match your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
