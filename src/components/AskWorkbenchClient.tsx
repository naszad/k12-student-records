'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Code2, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { NLQResponse } from '@/lib/nlq/types';

const SAMPLE_PROMPTS = [
  'Which 10th graders missed more than five days in September but are passing everything?',
  'Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?',
  'Compare grade distributions across sections of Algebra II',
  'Which 9th graders are failing at least 1 course?',
  'Which students have incomplete grades?',
  'Show counselor caseloads across both schools',
];

interface AuditRow {
  query_log_id: number;
  natural_question: string;
  translator_mode: string;
  execution_ms: number | null;
  row_count: number | null;
  status: string;
  created_at: string;
}

interface Props {
  initialResponse: NLQResponse;
  initialLogs: AuditRow[];
}

export function AskWorkbenchClient({ initialResponse, initialLogs }: Props) {
  const [question, setQuestion] = useState(initialResponse.question);
  const [response, setResponse] = useState<NLQResponse>(initialResponse);
  const [logs, setLogs] = useState<AuditRow[]>(initialLogs);
  const [loading, setLoading] = useState(false);

  async function runQuery(qText: string) {
    setQuestion(qText);
    setLoading(true);
    try {
      const res = await fetch('/api/nlq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: qText }),
      });
      const data = (await res.json()) as NLQResponse;
      setResponse(data);
      setLogs((prev) => [
        {
          query_log_id: Date.now(),
          natural_question: qText,
          translator_mode: data.translatorMode ?? 'local-semantic',
          execution_ms: data.executionMs ?? 0,
          row_count: data.rowCount ?? 0,
          status: data.status,
          created_at: new Date().toISOString(),
        },
        ...prev.slice(0, 9),
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Query Input & Sample Pills */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runQuery(question);
        }}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <label className="block text-sm font-semibold text-slate-800">
          Ask a plain-English counselor or administrator question
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., Which 10th graders missed more than five days in September but are passing everything?"
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {loading ? 'Running...' : 'Run Read-Only Query'}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void runQuery(prompt)}
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 text-left"
            >
              {prompt}
            </button>
          ))}
        </div>
      </form>

      {/* Safety Status + Interpreted Intent + Inspectable SQL */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Interpreted Question &amp; Applied Definitions
            </h2>
            {response.status === 'success' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" />
                {response.dbRole} · READ ONLY · {response.executionMs} ms
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
                <ShieldAlert className="h-3.5 w-3.5" />
                {response.status.toUpperCase()}
              </span>
            )}
          </div>

          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800 border border-slate-200">
            {response.interpretedQuestion}
          </p>

          {response.errorMessage && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
              {response.errorMessage}
            </div>
          )}

          {response.appliedDefinitions.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Operational Rules Applied
              </div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-600">
                {response.appliedDefinitions.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-slate-500">
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">
              translator: {response.translatorMode}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">
              limit: 200 rows max
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">
              timeout: 5000 ms
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-900 p-5 text-slate-100 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
              <Code2 className="h-4 w-4 text-emerald-400" />
              2. Generated Read-Only SQL (Inspectable)
            </h2>
            <span className="text-xs text-slate-400">
              {response.rowCount} row(s) returned
            </span>
          </div>
          <pre className="mt-3 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs leading-relaxed text-emerald-300">
            {response.sql ?? '-- Query rejected before SQL generation --'}
          </pre>
        </div>
      </div>

      {/* Results Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            3. Query Results ({response.rowCount} rows{response.truncated ? ', capped at 200' : ''})
          </h2>
        </div>

        {response.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  {response.columns.map((col) => (
                    <th key={col} className="px-4 py-3 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {response.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {response.columns.map((col) => {
                      const val = row[col];
                      const strVal = val === null || val === undefined ? '—' : String(val);
                      if (col === 'student_number' && val) {
                        return (
                          <td key={col} className="px-4 py-2.5 font-mono text-xs">
                            <Link
                              href={`/students/${strVal}`}
                              className="font-semibold text-blue-700 hover:underline"
                            >
                              {strVal}
                            </Link>
                          </td>
                        );
                      }
                      return (
                        <td key={col} className="px-4 py-2.5 whitespace-nowrap text-slate-700">
                          {strVal}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-8 text-center text-sm text-slate-500">
            {response.status === 'success'
              ? 'Query executed cleanly and returned 0 matching rows.'
              : 'No results returned because the query was rejected or failed validation.'}
          </div>
        )}
      </div>

      {/* Audit Log */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Recent NLQ Audit Trail (<code>nl_query_logs</code>)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Question</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Rows</th>
                <th className="px-4 py-2.5 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.query_log_id}>
                  <td className="px-4 py-2 text-slate-800">{l.natural_question}</td>
                  <td className="px-4 py-2 font-mono text-slate-600">{l.translator_mode}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        l.status === 'success'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {l.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right">{l.row_count ?? 0}</td>
                  <td className="px-4 py-2 text-right">{l.execution_ms ?? 0} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
