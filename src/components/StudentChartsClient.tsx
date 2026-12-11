'use client';

import { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';

export interface MarkingPeriodPoint {
  period: string;
  avgScore: number | null;
  courseCount: number;
}

interface StudentAskAIButtonProps {
  studentName: string;
  studentNumber: string;
}

export function StudentAskAIButton({
  studentName,
  studentNumber,
}: StudentAskAIButtonProps) {
  const { openWithPrompt } = useAssistantSidebar();
  const firstName = studentName.trim().split(/\s+/)[0] || studentName;

  return (
    <button
      type="button"
      onClick={() =>
        openWithPrompt(
          `Summarize ${studentName} (${studentNumber})'s attendance, grade trends, risk factors, and most similar peers.`,
          { autoSend: true },
        )
      }
      className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1"
    >
      <Sparkles className="h-4 w-4" />
      <span>Ask AI about {firstName}</span>
    </button>
  );
}

interface TooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: MarkingPeriodPoint }>;
}

function GradeTrendTooltip({ active, payload }: TooltipProps) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const pt = payload[0].payload;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="font-semibold text-gray-900">{pt.period}</div>
      <div className="mt-1 flex items-center justify-between gap-4">
        <span className="text-gray-600">Mean Score</span>
        <span className="font-mono font-bold text-blue-600">
          {pt.avgScore !== null ? pt.avgScore.toFixed(1) : 'N/A'}
        </span>
      </div>
      <div className="text-[11px] text-gray-500">
        Across {pt.courseCount} graded active course{pt.courseCount === 1 ? '' : 's'}
      </div>
    </div>
  );
}

interface StudentGradeTrendChartProps {
  points: MarkingPeriodPoint[];
}

export function StudentGradeTrendChart({ points }: StudentGradeTrendChartProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const validPoints = points.filter((p) => p.avgScore !== null);
  const firstValid = validPoints[0]?.avgScore ?? null;
  const lastValid = validPoints[validPoints.length - 1]?.avgScore ?? null;
  const overallDelta =
    firstValid !== null && lastValid !== null && validPoints.length >= 2
      ? lastValid - firstValid
      : null;

  return (
    <div className="flex h-full flex-col rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">
            Marking Period Grade Trend
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Mean numeric score across active enrollments (MP1 → MP2 → MP3)
          </p>
        </div>

        <div className="flex items-center gap-2">
          {lastValid !== null && (
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums text-gray-900">
                {lastValid.toFixed(1)}
              </div>
              <div className="text-[11px] text-gray-500">Latest avg</div>
            </div>
          )}
          {overallDelta !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                overallDelta <= -5
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : overallDelta >= 2
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-gray-200 bg-gray-100 text-gray-700'
              }`}
            >
              {overallDelta < 0 ? (
                <TrendingDown className="h-3.5 w-3.5" />
              ) : (
                <TrendingUp className="h-3.5 w-3.5" />
              )}
              {overallDelta > 0 ? '+' : ''}
              {overallDelta.toFixed(1)}
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 h-56 w-full flex-1">
        {mounted && validPoints.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={points}
              margin={{ top: 12, right: 16, left: -8, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
              <XAxis
                dataKey="period"
                tick={{ fill: '#4b5563', fontSize: 12 }}
                axisLine={{ stroke: '#d1d5db' }}
                tickLine={false}
              />
              <YAxis
                domain={[40, 100]}
                ticks={[40, 55, 70, 85, 100]}
                tick={{ fill: '#4b5563', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<GradeTrendTooltip />} />
              <Line
                type="monotone"
                dataKey="avgScore"
                stroke="#3b82f6"
                strokeWidth={2.5}
                dot={{ r: 5, fill: '#3b82f6', stroke: '#ffffff', strokeWidth: 2 }}
                activeDot={{ r: 7, fill: '#2563eb', stroke: '#ffffff', strokeWidth: 2 }}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-xs text-gray-500">
            {validPoints.length === 0
              ? 'No numeric marking period scores recorded for active enrollments.'
              : 'Rendering grade trend chart...'}
          </div>
        )}
      </div>
    </div>
  );
}
