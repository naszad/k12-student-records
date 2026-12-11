'use client';

import { useState } from 'react';
import Link from 'next/link';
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

export function RostersClient({
  teachers,
  initialTeacherId,
  initialSections,
}: Props) {
  const [teacherId, setTeacherId] = useState(initialTeacherId);
  const [sections, setSections] = useState<TeacherSectionRoster[]>(initialSections);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="text-sm font-medium text-slate-700">
          Select Teacher
          <select
            value={teacherId}
            onChange={(e) => void selectTeacher(e.target.value)}
            className="ml-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
          >
            {teachers.map((t) => (
              <option key={t.userId} value={t.userId}>
                {t.name} — {t.schoolName} ({t.department}, {t.sectionCount} sections)
              </option>
            ))}
          </select>
        </label>
        {loading && <span className="text-xs text-slate-500">Loading section rosters...</span>}
      </div>

      {sections.map((sec) => (
        <div
          key={sec.sectionId}
          className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-6 py-3.5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {sec.sectionCode} · {sec.courseTitle}
              </h2>
              <div className="text-xs text-slate-500">
                {sec.schoolName} · Period {sec.periodNumber} · Room {sec.room}
              </div>
            </div>
            <span className="rounded-full bg-white border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700">
              {sec.students.length} active students
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Student</th>
                  <th className="px-4 py-2.5 text-right">Grade</th>
                  <th className="px-4 py-2.5 text-right">MP1</th>
                  <th className="px-4 py-2.5 text-right">MP2</th>
                  <th className="px-4 py-2.5 text-right">MP3</th>
                  <th className="px-4 py-2.5 text-center">Letter</th>
                  <th className="px-4 py-2.5 text-right">Trend</th>
                  <th className="px-4 py-2.5 text-right">30d Att</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sec.students.map((st) => (
                  <tr key={st.studentId} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/students/${st.studentNumber}`}
                        className="font-medium text-blue-700 hover:underline"
                      >
                        {st.studentName}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-slate-400">
                        {st.studentNumber}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-600">
                      {st.gradeLevel === 0 ? 'K' : st.gradeLevel}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {st.mp1Score !== null ? st.mp1Score.toFixed(1) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {st.mp2Score !== null ? st.mp2Score.toFixed(1) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold">
                      {st.mp3Score !== null ? st.mp3Score.toFixed(1) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {st.latestLetter ? (
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-xs font-bold ${
                            st.latestLetter === 'F'
                              ? 'bg-rose-100 text-rose-800'
                              : st.latestLetter === 'D'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-800'
                          }`}
                        >
                          {st.latestLetter}
                        </span>
                      ) : (
                        <span className="text-xs text-amber-600">INC</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {st.scoreDelta !== null ? (
                        <span className={st.isDeclining ? 'font-bold text-rose-700' : 'text-slate-600'}>
                          {st.scoreDelta > 0 ? '+' : ''}
                          {st.scoreDelta.toFixed(1)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs">
                      {st.attendanceRate30d !== null
                        ? `${(st.attendanceRate30d * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
