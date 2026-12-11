'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Code2,
  MessagesSquare,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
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
  const { setIsOpen, openWithPrompt } = useAssistantSidebar();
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
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Counselor Plain-English Query Workbench
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-gray-600">
            Full-screen SQL transparency &amp; audit companion to the persistent AI Assistant
            sidebar. Translates counselor questions into inspectable, bounded PostgreSQL queries
            executed strictly under the read-only{' '}
            <code className="rounded bg-gray-200/80 px-1.5 py-0.5 font-mono text-xs font-semibold text-gray-800">
              nlq_reader
            </code>{' '}
            database role.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
        >
          <MessagesSquare className="h-4 w-4" />
          <span>Open RAG AI Sidebar</span>
        </button>
      </header>

      {/* Query Input & Sample Pills */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runQuery(question);
        }}
        className="space-y-4 rounded-lg border border-gray-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="nlq-workbench-input"
            className="text-sm font-semibold text-gray-900"
          >
            Ask a plain-English counselor or administrator question
          </label>
          <button
            type="button"
            onClick={() => {
              if (question.trim()) {
                openWithPrompt(question.trim(), { autoSend: true, newChat: true });
              } else {
                setIsOpen(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Ask this in AI Sidebar</span>
          </button>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="nlq-workbench-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., Which 10th graders missed more than five days in September but are passing everything?"
            className="flex-1 rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            <span>{loading ? 'Running...' : 'Run Read-Only Query'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void runQuery(prompt)}
              className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-left text-xs font-medium text-gray-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
            >
              {prompt}
            </button>
          ))}
        </div>
      </form>

      {/* Safety Status + Interpreted Intent + Inspectable SQL */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-gray-900">
              1. Interpreted Question &amp; Applied Definitions
            </h2>
            {response.status === 'success' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                <ShieldCheck className="h-3.5 w-3.5" />
                {response.dbRole} · READ ONLY · {response.executionMs} ms
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                <ShieldAlert className="h-3.5 w-3.5" />
                {response.status.toUpperCase()}
              </span>
            )}
          </div>

          <p className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800">
            {response.interpretedQuestion}
          </p>

          {response.errorMessage && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
              {response.errorMessage}
            </div>
          )}

          {response.appliedDefinitions.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Operational Rules Applied
              </div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-gray-600">
                {response.appliedDefinitions.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-gray-600">
            <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 font-mono">
              translator: {response.translatorMode}
            </span>
            <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 font-mono">
              limit: 200 rows max
            </span>
            <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 font-mono">
              timeout: 5000 ms
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-base font-semibold text-gray-900">
              <Code2 className="h-4 w-4 text-blue-600" />
              <span>2. Generated Read-Only SQL (Inspectable)</span>
            </h2>
            <span className="rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs font-medium text-gray-600">
              {response.rowCount} row(s) returned
            </span>
          </div>
          <pre className="mt-3 max-h-72 overflow-auto rounded-lg border border-gray-800 bg-gray-900 p-4 font-mono text-xs leading-relaxed text-emerald-300">
            {response.sql ?? '-- Query rejected before SQL generation --'}
          </pre>
        </div>
      </div>

      {/* Results Table */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <h2 className="text-base font-semibold text-gray-900">
            3. Query Results ({response.rowCount} rows{response.truncated ? ', capped at 200' : ''})
          </h2>
        </div>

        {response.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-600">
                <tr>
                  {response.columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-4 py-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {response.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className={`${
                      idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                    } transition-colors hover:bg-blue-50/40`}
                  >
                    {response.columns.map((col) => {
                      const val = row[col];
                      const strVal = val === null || val === undefined ? '—' : String(val);
                      if (col === 'student_number' && val) {
                        return (
                          <td key={col} className="px-4 py-2.5 font-mono text-xs">
                            <Link
                              href={`/students/${strVal}`}
                              className="font-semibold text-blue-600 hover:underline"
                            >
                              {strVal}
                            </Link>
                          </td>
                        );
                      }
                      return (
                        <td
                          key={col}
                          className="whitespace-nowrap px-4 py-2.5 text-gray-700"
                        >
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
          <div className="px-6 py-10 text-center text-sm text-gray-500">
            {response.status === 'success'
              ? 'Query executed cleanly and returned 0 matching rows.'
              : 'No results returned because the query was rejected or failed validation.'}
          </div>
        )}
      </section>

      {/* Audit Log */}
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-base font-semibold text-gray-900">
            Recent NLQ Audit Trail (
            <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-gray-700">
              nl_query_logs
            </code>
            )
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-xs">
            <thead className="sticky top-0 z-10 bg-gray-50 text-left font-semibold uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-4 py-3">Question</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Rows</th>
                <th className="px-4 py-3 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {logs.map((l, idx) => (
                <tr
                  key={l.query_log_id}
                  className={`${
                    idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                  } transition-colors hover:bg-blue-50/40`}
                >
                  <td className="px-4 py-2.5 font-medium text-gray-800">
                    {l.natural_question}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-gray-600">
                    {l.translator_mode}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 font-semibold ${
                        l.status === 'success'
                          ? 'border-green-200 bg-green-50 text-green-800'
                          : 'border-red-200 bg-red-50 text-red-800'
                      }`}
                    >
                      {l.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-gray-700">
                    {l.row_count ?? 0}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-gray-700">
                    {l.execution_ms ?? 0} ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
