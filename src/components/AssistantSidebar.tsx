'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Edit3,
  MessagesSquare,
  Minus,
  MoveDown,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Table2,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAssistantSidebar } from '@/context/AssistantSidebarContext';
import { RiskBadge, StudentAvatar } from '@/components/ui/Primitives';
import type {
  AssistantActionLink,
  AssistantChatSummary,
  AssistantMessageDto,
  AssistantMessageParts,
  AssistantPageContext,
  AssistantSimilarStudent,
  AssistantSqlExecution,
  RagSourceItem,
} from '@/lib/rag/types';

const CURRENT_CHAT_STORAGE_KEY = 'k12AssistantCurrentChatId';

function formatColumnLabel(col: string): string {
  return col
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatDocTypeLabel(docType: string): string {
  return docType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatCellValue(col: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (col.includes('rate') && value >= 0 && value <= 1) {
      return `${(value * 100).toFixed(1)}%`;
    }
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  const str = String(value);
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(str)) {
    return str.slice(0, 10);
  }
  if (/^-?\d+\.\d{3,}$/.test(str)) {
    const parsed = Number(str);
    if (!Number.isNaN(parsed)) {
      if (col.includes('rate') && parsed >= 0 && parsed <= 1) {
        return `${(parsed * 100).toFixed(1)}%`;
      }
      return parsed.toFixed(2);
    }
  }
  return str;
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

function getContextLabel(ctx: AssistantPageContext): string {
  if (ctx.studentNumber) {
    return `Student 360 · ${ctx.studentNumber}`;
  }
  if (ctx.pathname === '/early-warning') return 'Early Warning';
  if (ctx.pathname === '/sections') {
    return ctx.courseCode
      ? `Section Equity · ${ctx.courseCode}`
      : 'Section Equity';
  }
  if (ctx.pathname === '/rosters') return 'Teacher Rosters';
  return 'District Overview';
}

function TypingDots() {
  return (
    <span className="typing-dots" aria-hidden="true">
      <span className="typing-dot" />
      <span className="typing-dot" />
      <span className="typing-dot" />
    </span>
  );
}

function InlineResultTable({
  sqlExecution,
}: {
  sqlExecution: AssistantSqlExecution;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = sqlExecution.previewRows ?? [];
  if (rows.length === 0) return null;

  const columns =
    sqlExecution.columns && sqlExecution.columns.length > 0
      ? sqlExecution.columns
      : Object.keys(rows[0] ?? {});

  const visibleColumns = columns.slice(0, 12);
  const initialLimit = 6;
  const visibleRows = expanded ? rows : rows.slice(0, initialLimit);
  const hasMorePreview = rows.length > initialLimit;

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-2.5 py-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-gray-700">
          <Table2 className="h-3.5 w-3.5 text-blue-600" />
          Result Preview
        </span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-gray-500">
            {visibleRows.length} / {sqlExecution.rowCount} rows
          </span>
          {hasMorePreview && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="font-medium text-blue-600 hover:text-blue-700 hover:underline"
            >
              {expanded ? 'Show less' : `Show ${rows.length}`}
            </button>
          )}
        </div>
      </div>

      <div className="k12-scrollbar max-h-56 overflow-auto">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead className="sticky top-0 bg-gray-50/95 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
            <tr className="border-b border-gray-200">
              {visibleColumns.map((col) => (
                <th key={col} className="whitespace-nowrap px-2.5 py-1.5">
                  {formatColumnLabel(col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {visibleRows.map((row, rowIdx) => (
              <tr
                key={rowIdx}
                className={
                  rowIdx % 2 === 0
                    ? 'bg-white hover:bg-blue-50/40'
                    : 'bg-gray-50/50 hover:bg-blue-50/40'
                }
              >
                {visibleColumns.map((col) => {
                  const raw = row[col];
                  const formatted = formatCellValue(col, raw);
                  const isStudentLink =
                    (col === 'student_number' || col === 'studentNumber') &&
                    typeof raw === 'string' &&
                    raw.length > 0;
                  const looksLikeStudentId =
                    !isStudentLink &&
                    typeof raw === 'string' &&
                    /^STU-[A-Z0-9-]+$/i.test(raw);

                  return (
                    <td
                      key={col}
                      className="max-w-[140px] truncate whitespace-nowrap px-2.5 py-1.5 text-gray-800 tabular-nums"
                      title={formatted}
                    >
                      {isStudentLink || looksLikeStudentId ? (
                        <Link
                          href={`/students/${encodeURIComponent(String(raw))}`}
                          className="font-mono font-medium text-blue-600 hover:text-blue-700 hover:underline"
                        >
                          {formatted}
                        </Link>
                      ) : (
                        formatted
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SimilarPeersCard({
  students,
}: {
  students: AssistantSimilarStudent[];
}) {
  if (!students || students.length === 0) return null;

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-2.5 py-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-gray-700">
          <Users className="h-3.5 w-3.5 text-blue-600" />
          Similar Behavioral Peers (pgvector)
        </span>
        <span className="font-mono text-[10px] text-gray-500">
          Top {students.length}
        </span>
      </div>
      <div className="divide-y divide-gray-100">
        {students.map((peer) => (
          <Link
            key={peer.studentNumber}
            href={`/students/${encodeURIComponent(peer.studentNumber)}`}
            className="flex items-center justify-between gap-2 px-2.5 py-2 transition-colors hover:bg-blue-50/40"
          >
            <div className="flex min-w-0 items-center gap-2">
              <StudentAvatar name={peer.fullName} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-gray-900">
                  {peer.fullName}
                </div>
                <div className="truncate text-[10px] text-gray-500">
                  {peer.studentNumber} · Gr {peer.gradeLevel} ·{' '}
                  {peer.schoolName}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                {(peer.cosineSimilarity * 100).toFixed(1)}%
              </span>
              <RiskBadge tier={peer.riskTier} />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function RagSourcesDrawer({ sources }: { sources: RagSourceItem[] }) {
  const [open, setOpen] = useState(false);
  if (!sources || sources.length === 0) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
      >
        <span className="inline-flex items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 text-blue-600" />
          Retrieved RAG Sources ({sources.length})
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-gray-500 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="mt-1.5 space-y-1.5">
          {sources.map((src, idx) => (
            <div
              key={`${src.docId}-${idx}`}
              className="rounded-md border border-gray-200 bg-white p-2.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-800">
                      S{idx + 1}
                    </span>
                    <span className="font-semibold text-gray-900">
                      {src.title}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-gray-500">
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">
                      {formatDocTypeLabel(src.docType)}
                    </span>
                    <span className="font-mono text-gray-400">
                      {src.sourceRef}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5 font-mono text-[10px] text-gray-500">
                  <span title="pgvector cosine similarity">
                    vec {(src.vectorScore * 100).toFixed(0)}%
                  </span>
                  <span title="Reciprocal Rank Fusion score">
                    RRF {src.rrfScore.toFixed(3)}
                  </span>
                </div>
              </div>
              {src.snippet && (
                <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-gray-600">
                  {src.snippet}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SqlDisclosureDrawer({
  sqlExecution,
  sqlExecutions,
}: {
  sqlExecution: AssistantSqlExecution;
  sqlExecutions?: AssistantSqlExecution[];
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const queries = useMemo(() => {
    if (sqlExecutions && sqlExecutions.length > 0) return sqlExecutions;
    return sqlExecution?.sql ? [sqlExecution] : [];
  }, [sqlExecution, sqlExecutions]);

  if (queries.length === 0) return null;

  const safeIdx =
    activeIdx !== null && activeIdx >= 0 && activeIdx < queries.length
      ? activeIdx
      : queries.length - 1;
  const activeQuery = queries[safeIdx] ?? sqlExecution;
  if (!activeQuery?.sql) return null;

  const totalMs = queries.reduce((sum, q) => sum + (q.executionMs || 0), 0);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeQuery.sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span className="truncate">
            Executed SQL{queries.length > 1 ? ` (${queries.length} queries)` : ''} ·{' '}
            <span className="font-mono text-[11px] text-emerald-700">
              {activeQuery.dbRole || 'nlq_reader'}
            </span>{' '}
            · {sqlExecution.rowCount} rows · {queries.length > 1 ? totalMs : activeQuery.executionMs}ms
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-gray-500 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="mt-1.5 space-y-2 rounded-md border border-gray-200 bg-white p-2.5 text-xs">
          {queries.length > 1 && (
            <div className="flex flex-wrap items-center gap-1 border-b border-gray-100 pb-2">
              {queries.map((q, idx) => (
                <button
                  key={`${idx}-${q.executionMs}`}
                  type="button"
                  onClick={() => {
                    setActiveIdx(idx);
                    setCopied(false);
                  }}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    idx === safeIdx
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  Query {idx + 1} ({q.rowCount}r)
                </button>
              ))}
            </div>
          )}

          {activeQuery.interpretedQuestion && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                Interpreted Query
              </div>
              <p className="mt-0.5 text-gray-800">
                {activeQuery.interpretedQuestion}
              </p>
            </div>
          )}

          {activeQuery.appliedDefinitions &&
            activeQuery.appliedDefinitions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {activeQuery.appliedDefinitions.map((def, i) => (
                  <span
                    key={i}
                    className="rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700"
                  >
                    {def}
                  </span>
                ))}
              </div>
            )}

          <div className="relative overflow-hidden rounded-md bg-slate-900 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1 text-[10px] text-slate-400">
              <span className="font-mono">
                {activeQuery.translatorMode || 'local-semantic'} · READ ONLY · {activeQuery.rowCount} rows · {activeQuery.executionMs}ms
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="k12-scrollbar max-h-48 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed">
              <code>{activeQuery.sql}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function ActionLinksRow({ links }: { links: AssistantActionLink[] }) {
  if (!links || links.length === 0) return null;

  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {links.map((link, idx) => (
        <Link
          key={`${link.href}-${idx}`}
          href={link.href}
          title={link.description}
          className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700"
        >
          <span>{link.label}</span>
          <ArrowUpRight className="h-3.5 w-3.5 text-blue-600" />
        </Link>
      ))}
    </div>
  );
}

export function AssistantSidebar() {
  const { isOpen, setIsOpen } = useAssistantSidebar();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [chatList, setChatList] = useState<AssistantChatSummary[]>([]);
  const [llmStatus, setLlmStatus] = useState<{
    provider: 'openai' | 'gemini' | 'local';
    model: string;
    externalConfigured: boolean;
  }>({
    provider: 'local',
    model: 'local-rag+semantic',
    externalConfigured: false,
  });
  const [currentChatId, setCurrentChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessageDto[]>([]);
  const [input, setInput] = useState('');
  const [isLoadingChats, setIsLoadingChats] = useState(false);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [showChatDropdown, setShowChatDropdown] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);

  // Inline title editing state (matching EntryPoint ChatAssistant UX)
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editingTitle, setEditingTitle] = useState('');
  const [isTitleHovered, setIsTitleHovered] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const initializedRef = useRef(false);
  const streamingRef = useRef(false);

  // Derive live route/page context
  const pageContext = useMemo<AssistantPageContext>(() => {
    const studentMatch = pathname?.match(/^\/students\/([^/?#]+)/);
    const studentNumber = studentMatch
      ? decodeURIComponent(studentMatch[1])
      : undefined;
    const courseCode = searchParams?.get('courseCode') || undefined;
    const schoolId = searchParams?.get('schoolId') || undefined;
    return {
      pathname: pathname || '/',
      ...(studentNumber ? { studentNumber } : {}),
      ...(courseCode ? { courseCode } : {}),
      ...(schoolId ? { schoolId } : {}),
    };
  }, [pathname, searchParams]);

  const contextLabel = useMemo(
    () => getContextLabel(pageContext),
    [pageContext]
  );

  const starterPrompts = useMemo(
    () => [
      {
        tag: 'Scenario 3',
        text: 'Which 10th graders missed more than five days in September but are passing everything?',
      },
      {
        tag: 'Scenario 1',
        text: 'Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?',
      },
      {
        tag: 'Scenario 2',
        text: 'Compare grade distributions across sections of Algebra II',
      },
      pageContext.studentNumber
        ? {
            tag: 'This Student',
            text: 'Why is this student flagged and who are their most similar peers?',
          }
        : {
            tag: 'RAG Policy',
            text: 'How does Oakridge define passing everything and a declining course?',
          },
    ],
    [pageContext.studentNumber]
  );

  const activeChat = useMemo(
    () => chatList.find((c) => c.chatId === currentChatId) ?? null,
    [chatList, currentChatId]
  );

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  const persistCurrentChatId = useCallback((chatId: string | null) => {
    if (typeof window === 'undefined') return;
    try {
      if (chatId) {
        window.localStorage.setItem(CURRENT_CHAT_STORAGE_KEY, chatId);
      } else {
        window.localStorage.removeItem(CURRENT_CHAT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadChatList = useCallback(async (): Promise<AssistantChatSummary[]> => {
    try {
      setIsLoadingChats(true);
      const res = await fetch('/api/assistant/chats', { cache: 'no-store' });
      if (!res.ok) return [];
      const data = await res.json();
      const list = Array.isArray(data.chats) ? data.chats : [];
      setChatList(list);
      if (data.llm && typeof data.llm === 'object') {
        setLlmStatus({
          provider:
            data.llm.provider === 'openai' || data.llm.provider === 'gemini'
              ? data.llm.provider
              : 'local',
          model: String(data.llm.model || 'local-rag+semantic'),
          externalConfigured: Boolean(data.llm.externalConfigured),
        });
      }
      return list;
    } catch {
      return [];
    } finally {
      setIsLoadingChats(false);
    }
  }, []);

  const loadThread = useCallback(
    async (chatId: string) => {
      try {
        setIsLoadingThread(true);
        const res = await fetch(
          `/api/assistant/chats/${encodeURIComponent(chatId)}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return false;
        const data = await res.json();
        setCurrentChatId(chatId);
        persistCurrentChatId(chatId);
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        return true;
      } catch {
        return false;
      } finally {
        setIsLoadingThread(false);
      }
    },
    [persistCurrentChatId]
  );

  // Initial load of saved conversations on mount
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const init = async () => {
      const chats = await loadChatList();
      if (typeof window === 'undefined') return;
      const savedChatId = window.localStorage.getItem(CURRENT_CHAT_STORAGE_KEY);
      if (savedChatId && chats.some((c) => c.chatId === savedChatId)) {
        await loadThread(savedChatId);
      }
    };

    void init();
  }, [loadChatList, loadThread]);

  // Close title edit when rail closes
  useEffect(() => {
    if (!isOpen && isEditingTitle) {
      setIsEditingTitle(false);
      setEditingTitle('');
    }
  }, [isOpen, isEditingTitle]);

  // Close chat switcher dropdown on outside click
  useEffect(() => {
    if (!showChatDropdown) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setShowChatDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showChatDropdown]);

  // Track scroll position for "Jump to bottom" floating button
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const onScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = container;
      const nearBottom = scrollHeight - scrollTop - clientHeight < 96;
      setShowJumpToBottom(!nearBottom);
    };
    container.addEventListener('scroll', onScroll);
    return () => container.removeEventListener('scroll', onScroll);
  }, []);

  // Auto-scroll on new messages or streaming deltas when near bottom
  useEffect(() => {
    if (messages.length > 0 && !showJumpToBottom) {
      scrollToBottom(false);
    }
  }, [messages, isStreaming, showJumpToBottom, scrollToBottom]);

  // Focus composer when opening
  useEffect(() => {
    if (isOpen && !isEditingTitle) {
      const timer = setTimeout(() => textareaRef.current?.focus(), 220);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isEditingTitle]);

  const handleNewChat = useCallback(async () => {
    if (streamingRef.current) return;
    setIsEditingTitle(false);
    setShowChatDropdown(false);
    setMessages([]);
    setInput('');
    try {
      const res = await fetch('/api/assistant/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageContext }),
      });
      if (res.ok) {
        const data = await res.json();
        const newId = data.chatId ?? data.chat?.chatId ?? null;
        setCurrentChatId(newId);
        persistCurrentChatId(newId);
        await loadChatList();
      } else {
        setCurrentChatId(null);
        persistCurrentChatId(null);
      }
    } catch {
      setCurrentChatId(null);
      persistCurrentChatId(null);
    }
    textareaRef.current?.focus();
  }, [loadChatList, pageContext, persistCurrentChatId]);

  const handleSwitchChat = async (chatId: string) => {
    setShowChatDropdown(false);
    setIsEditingTitle(false);
    if (chatId === currentChatId) return;
    await loadThread(chatId);
  };

  const handleDeleteChat = async (chatId: string) => {
    try {
      const res = await fetch(
        `/api/assistant/chats?chatId=${encodeURIComponent(chatId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) return;
      const updated = await loadChatList();
      if (chatId === currentChatId) {
        if (updated.length > 0) {
          await loadThread(updated[0].chatId);
        } else {
          setCurrentChatId(null);
          persistCurrentChatId(null);
          setMessages([]);
        }
      }
    } catch {
      // Ignore transient failure
    }
  };

  const startEditingTitle = () => {
    if (!currentChatId) return;
    setEditingTitle(activeChat?.title || 'New conversation');
    setIsEditingTitle(true);
  };

  const cancelEditingTitle = () => {
    setIsEditingTitle(false);
    setEditingTitle('');
  };

  const saveTitle = async () => {
    if (!currentChatId) {
      cancelEditingTitle();
      return;
    }
    const trimmed = editingTitle.trim();
    if (!trimmed || trimmed === activeChat?.title) {
      cancelEditingTitle();
      return;
    }
    try {
      const res = await fetch('/api/assistant/chats', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: currentChatId, title: trimmed }),
      });
      if (res.ok) {
        await loadChatList();
      }
    } finally {
      setIsEditingTitle(false);
      setEditingTitle('');
    }
  };

  const submitFeedback = async (
    messageId: string,
    sentiment: 'positive' | 'neutral' | 'negative'
  ) => {
    if (!currentChatId || messageId.startsWith('tmp-')) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.messageId === messageId ? { ...m, feedback: sentiment } : m
      )
    );
    try {
      await fetch(
        `/api/assistant/chats/${encodeURIComponent(
          currentChatId
        )}/messages/${encodeURIComponent(messageId)}/feedback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sentiment }),
        }
      );
    } catch {
      // Keep optimistic state silently
    }
  };

  const sendPrompt = useCallback(
    async (rawText: string, options?: { forceNewChat?: boolean }) => {
      const trimmed = rawText.trim();
      if (!trimmed || streamingRef.current) return;

      streamingRef.current = true;
      setIsStreaming(true);
      setStreamStatus('Retrieving pgvector knowledge...');
      setShowJumpToBottom(false);

      const activeChatId = options?.forceNewChat ? null : currentChatId;
      if (options?.forceNewChat) {
        setCurrentChatId(null);
        persistCurrentChatId(null);
      }

      const nowIso = new Date().toISOString();
      const tempUserId = `tmp-user-${Date.now()}`;
      const tempAssistantId = `tmp-assistant-${Date.now()}`;

      const optimisticUser: AssistantMessageDto = {
        messageId: tempUserId,
        chatId: activeChatId || 'pending',
        role: 'user',
        content: trimmed,
        parts: { pageContext },
        metadata: {},
        createdAt: nowIso,
      };

      const optimisticAssistant: AssistantMessageDto = {
        messageId: tempAssistantId,
        chatId: activeChatId || 'pending',
        role: 'assistant',
        content: '',
        parts: {},
        metadata: {},
        createdAt: nowIso,
      };

      setMessages((prev) =>
        options?.forceNewChat
          ? [optimisticUser, optimisticAssistant]
          : [...prev, optimisticUser, optimisticAssistant]
      );
      setInput('');

      const updateStreamingAssistant = (
        updater: (msg: AssistantMessageDto) => AssistantMessageDto
      ) => {
        setMessages((prev) =>
          prev.map((m) => (m.messageId === tempAssistantId ? updater(m) : m))
        );
      };

      try {
        const response = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          },
          body: JSON.stringify({
            ...(activeChatId ? { chatId: activeChatId } : {}),
            message: trimmed,
            pageContext,
            stream: true,
          }),
        });

        if (!response.ok) {
          let errMsg = `Assistant request failed (HTTP ${response.status})`;
          try {
            const errJson = await response.json();
            if (errJson?.error) errMsg = String(errJson.error);
          } catch {
            // Keep HTTP status message
          }
          updateStreamingAssistant((m) => ({
            ...m,
            content: errMsg,
            parts: {
              ...m.parts,
              rejected: true,
              rejectionReason: errMsg,
            },
          }));
          return;
        }

        const contentType = response.headers.get('content-type') || '';

        // Non-streaming JSON fallback
        if (contentType.includes('application/json') || !response.body) {
          const data = await response.json();
          const resolvedChatId = data.chatId ?? activeChatId ?? null;
          if (resolvedChatId) {
            setCurrentChatId(resolvedChatId);
            persistCurrentChatId(resolvedChatId);
          }
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId === tempUserId && data.userMessage) {
                return data.userMessage as AssistantMessageDto;
              }
              if (m.messageId === tempAssistantId && data.assistantMessage) {
                return data.assistantMessage as AssistantMessageDto;
              }
              return m;
            })
          );
          await loadChatList();
          return;
        }

        // SSE Streaming parser
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let resolvedChatId: string | null = activeChatId;

        const processEventBlock = (block: string) => {
          const dataLines = block
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());

          if (dataLines.length === 0) return;
          const rawJson = dataLines.join('\n');
          if (!rawJson || rawJson === '[DONE]') return;

          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(rawJson) as Record<string, unknown>;
          } catch {
            return;
          }

          const evType = typeof ev.type === 'string' ? ev.type : '';

          if (evType === 'chat') {
            const chatObj = ev.chat as { chatId?: string } | undefined;
            const cid =
              (typeof ev.chatId === 'string' ? ev.chatId : undefined) ??
              chatObj?.chatId ??
              null;
            if (cid) {
              resolvedChatId = cid;
              setCurrentChatId(cid);
              persistCurrentChatId(cid);
            }
          } else if (evType === 'status') {
            const label =
              (typeof ev.label === 'string' && ev.label) ||
              (typeof ev.message === 'string' && ev.message) ||
              (typeof ev.status === 'string' && ev.status) ||
              (typeof ev.stage === 'string' && ev.stage) ||
              null;
            if (label) setStreamStatus(label);
          } else if (evType === 'rag_sources') {
            const sources = (ev.ragSources ??
              ev.sources ??
              ev.data) as RagSourceItem[] | undefined;
            if (Array.isArray(sources)) {
              updateStreamingAssistant((m) => ({
                ...m,
                parts: { ...m.parts, ragSources: sources },
              }));
            }
          } else if (evType === 'sql_result') {
            const sqlExec = (ev.sqlExecution ??
              ev.sqlResult ??
              ev.data) as AssistantSqlExecution | null | undefined;
            if (sqlExec !== undefined) {
              updateStreamingAssistant((m) => ({
                ...m,
                parts: { ...m.parts, sqlExecution: sqlExec },
              }));
            }
          } else if (evType === 'sql_executions') {
            const list = (ev.sqlExecutions ??
              ev.data) as AssistantSqlExecution[] | undefined;
            if (Array.isArray(list)) {
              updateStreamingAssistant((m) => ({
                ...m,
                parts: { ...m.parts, sqlExecutions: list },
              }));
            }
          } else if (evType === 'similar_students') {
            const peers = (ev.similarStudents ??
              ev.students ??
              ev.data) as AssistantSimilarStudent[] | undefined;
            if (Array.isArray(peers)) {
              updateStreamingAssistant((m) => ({
                ...m,
                parts: { ...m.parts, similarStudents: peers },
              }));
            }
          } else if (evType === 'action_links') {
            const links = (ev.actionLinks ??
              ev.links ??
              ev.data) as AssistantActionLink[] | undefined;
            if (Array.isArray(links)) {
              updateStreamingAssistant((m) => ({
                ...m,
                parts: { ...m.parts, actionLinks: links },
              }));
            }
          } else if (evType === 'text_delta') {
            const delta =
              (typeof ev.delta === 'string' ? ev.delta : undefined) ??
              (typeof ev.text === 'string' ? ev.text : undefined) ??
              (typeof ev.content === 'string' ? ev.content : '');
            if (delta) {
              updateStreamingAssistant((m) => ({
                ...m,
                content: m.content + delta,
              }));
            }
          } else if (evType === 'done') {
            const finalAssistant = (ev.message ??
              ev.assistantMessage) as AssistantMessageDto | undefined;
            const finalUser = ev.userMessage as AssistantMessageDto | undefined;
            const doneChatId =
              (typeof ev.chatId === 'string' ? ev.chatId : undefined) ??
              finalAssistant?.chatId ??
              resolvedChatId;

            if (doneChatId) {
              resolvedChatId = doneChatId;
              setCurrentChatId(doneChatId);
              persistCurrentChatId(doneChatId);
            }

            if (finalAssistant || finalUser) {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.messageId === tempUserId && finalUser) {
                    return finalUser;
                  }
                  if (m.messageId === tempAssistantId && finalAssistant) {
                    return finalAssistant;
                  }
                  return m;
                })
              );
            }
            setStreamStatus(null);
          } else if (evType === 'error') {
            const errText =
              (typeof ev.error === 'string' && ev.error) ||
              (typeof ev.message === 'string' && ev.message) ||
              'An unexpected error occurred while answering your question.';
            updateStreamingAssistant((m) => ({
              ...m,
              content: m.content || errText,
              parts: {
                ...m.parts,
                rejected: true,
                rejectionReason: errText,
              },
            }));
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            if (block.trim()) processEventBlock(block);
          }
        }

        if (buffer.trim()) {
          processEventBlock(buffer);
        }

        await loadChatList();
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to reach the AI assistant service.';
        updateStreamingAssistant((m) => ({
          ...m,
          content: message,
          parts: {
            ...m.parts,
            rejected: true,
            rejectionReason: message,
          },
        }));
      } finally {
        streamingRef.current = false;
        setIsStreaming(false);
        setStreamStatus(null);
      }
    },
    [currentChatId, loadChatList, pageContext, persistCurrentChatId]
  );

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  return (
    <aside
      aria-label="AI Assistant"
      aria-hidden={!isOpen}
      className={`fixed top-0 right-0 z-40 flex h-full w-full flex-col border-l border-gray-200 bg-white shadow-assistant-rail transition-transform duration-300 ease-in-out sm:w-[420px] ${
        isOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'
      }`}
    >
      {/* Header Bar (EntryPoint-inspired thread header) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={currentChatId && !isEditingTitle ? startEditingTitle : undefined}
            onMouseEnter={() => currentChatId && setIsTitleHovered(true)}
            onMouseLeave={() => setIsTitleHovered(false)}
            disabled={!currentChatId || isEditingTitle}
            aria-label="Rename conversation"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-600 transition-colors hover:bg-blue-100 disabled:hover:bg-blue-50"
          >
            {isTitleHovered && currentChatId && !isEditingTitle ? (
              <Edit3 className="h-4 w-4" />
            ) : (
              <MessagesSquare className="h-4 w-4" />
            )}
          </button>

          {isEditingTitle ? (
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <input
                type="text"
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void saveTitle();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEditingTitle();
                  }
                }}
                autoFocus
                placeholder="Conversation title"
                className="min-w-0 flex-1 rounded-md border border-blue-400 bg-white px-2 py-1 text-sm font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <button
                type="button"
                onClick={() => void saveTitle()}
                aria-label="Save title"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
              >
                <Check className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={cancelEditingTitle}
                aria-label="Cancel rename"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-red-600 hover:bg-red-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="relative flex min-w-0 flex-1 items-center gap-1" ref={dropdownRef}>
              <button
                type="button"
                onClick={currentChatId ? startEditingTitle : undefined}
                onMouseEnter={() => currentChatId && setIsTitleHovered(true)}
                onMouseLeave={() => setIsTitleHovered(false)}
                title={
                  currentChatId
                    ? 'Click to rename conversation'
                    : 'AI Assistant'
                }
                className={`truncate text-left text-sm font-semibold text-gray-900 ${
                  currentChatId ? 'cursor-pointer hover:text-blue-700' : 'cursor-default'
                }`}
              >
                {activeChat?.title || 'AI Assistant'}
              </button>

              {chatList.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowChatDropdown((prev) => !prev);
                    if (!showChatDropdown) void loadChatList();
                  }}
                  aria-label="Switch conversation"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      showChatDropdown ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}

              {/* Saved Threads Dropdown */}
              {showChatDropdown && (
                <div className="k12-scrollbar absolute top-full left-0 z-50 mt-2 max-h-72 w-72 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                  <div className="border-b border-gray-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Saved Conversations ({chatList.length})
                  </div>
                  {isLoadingChats && chatList.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-gray-500">
                      Loading conversations...
                    </div>
                  ) : (
                    chatList.map((chat) => {
                      const selected = chat.chatId === currentChatId;
                      return (
                        <div
                          key={chat.chatId}
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 text-xs transition-colors ${
                            selected
                              ? 'bg-blue-50 text-blue-800'
                              : 'text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSwitchChat(chat.chatId)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate font-medium">
                              {chat.title || 'New conversation'}
                            </div>
                            <div className="mt-0.5 text-[10px] text-gray-500">
                              {chat.messageCount} msg
                              {chat.messageCount === 1 ? '' : 's'}
                              {chat.updatedAt
                                ? ` · ${formatShortDate(chat.updatedAt)}`
                                : ''}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteChat(chat.chatId);
                            }}
                            aria-label={`Delete ${chat.title}`}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Header Actions: + New and Minimize */}
        <div className="flex shrink-0 items-center gap-1">
          {!isEditingTitle && (
            <button
              type="button"
              onClick={() => void handleNewChat()}
              disabled={isStreaming}
              aria-label="Start new conversation"
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          )}
          <button
            type="button"
            id="assistant-sidebar-close"
            onClick={() => setIsOpen(false)}
            aria-label="Minimize AI Assistant"
            title="Minimize (⌘J)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Thread Body */}
      <div
        ref={messagesContainerRef}
        className="k12-scrollbar relative flex-1 overflow-y-auto px-4 py-4"
      >
        {isLoadingThread ? (
          <div className="flex h-full items-center justify-center text-xs text-gray-500">
            Loading conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col justify-between py-2">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-gray-900">
                    Oakridge Counselor Assistant
                  </h2>
                  <p className="text-xs text-gray-500">
                    pgvector Hybrid RAG + read-only SQL (
                    <span className="font-mono">nlq_reader</span>)
                  </p>
                </div>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-gray-600">
                Ask plain-English questions—or run read-only{' '}
                <span className="font-mono text-[11px] text-gray-800">SELECT</span>{' '}
                queries—about attendance, grades, courses, teachers, section equity,
                district policies, or the student on screen.
              </p>

              <div className="mt-4 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  Suggested Prompts
                </div>
                {starterPrompts.map((item) => (
                  <button
                    key={item.text}
                    type="button"
                    onClick={() => void sendPrompt(item.text)}
                    className="group flex w-full flex-col items-start gap-1 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2.5 text-left transition-all hover:border-blue-300 hover:bg-blue-50/40"
                  >
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-100">
                      {item.tag}
                    </span>
                    <span className="text-xs leading-snug text-gray-800 group-hover:text-gray-950">
                      {item.text}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3 pb-2">
            {messages.map((message) => {
              const isUser = message.role === 'user';
              const parts: AssistantMessageParts = message.parts || {};
              const isTemp = message.messageId.startsWith('tmp-');

              return (
                <div
                  key={message.messageId}
                  className={`animate-fade-in flex flex-col ${
                    isUser ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={
                      isUser
                        ? 'ml-auto max-w-[88%] rounded-xl bg-blue-100 px-3.5 py-2.5 text-sm text-gray-900'
                        : 'mr-auto w-full max-w-[96%] rounded-xl bg-gray-100 px-3.5 py-3 text-sm text-gray-900'
                    }
                  >
                    {isUser ? (
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {message.content}
                      </p>
                    ) : (
                      <>
                        {parts.rejected && (
                          <div className="mb-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800">
                            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                            <div>
                              <div className="font-semibold">
                                Blocked by Read-Only SQL Guard
                              </div>
                              {parts.rejectionReason && (
                                <p className="mt-0.5 text-[11px] text-red-700">
                                  {parts.rejectionReason}
                                </p>
                              )}
                            </div>
                          </div>
                        )}

                        {message.content ? (
                          <div className="assistant-markdown break-words">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a: ({ href, children }) => {
                                  const targetHref = href || '#';
                                  if (targetHref.startsWith('/')) {
                                    return (
                                      <Link
                                        href={targetHref}
                                        className="font-medium text-blue-600 hover:text-blue-700 hover:underline"
                                      >
                                        {children}
                                      </Link>
                                    );
                                  }
                                  return (
                                    <a
                                      href={targetHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-medium text-blue-600 hover:underline"
                                    >
                                      {children}
                                    </a>
                                  );
                                },
                              }}
                            >
                              {message.content}
                            </ReactMarkdown>
                          </div>
                        ) : isStreaming && isTemp ? (
                          <div className="flex items-center gap-2 py-0.5 text-xs text-gray-500">
                            <TypingDots />
                            <span>{streamStatus || 'Working...'}</span>
                          </div>
                        ) : null}

                        {/* Compact Inline Result Table Preview */}
                        {parts.sqlExecution &&
                          parts.sqlExecution.previewRows &&
                          parts.sqlExecution.previewRows.length > 0 && (
                            <InlineResultTable
                              sqlExecution={parts.sqlExecution}
                            />
                          )}

                        {/* Behaviorally Similar Peers Strip */}
                        {parts.similarStudents &&
                          parts.similarStudents.length > 0 && (
                            <SimilarPeersCard
                              students={parts.similarStudents}
                            />
                          )}

                        {/* Collapsible Retrieved RAG Sources */}
                        {parts.ragSources && parts.ragSources.length > 0 && (
                          <RagSourcesDrawer sources={parts.ragSources} />
                        )}

                        {/* Collapsible Executed SQL Transparency Block */}
                        {parts.sqlExecution && parts.sqlExecution.sql && (
                          <SqlDisclosureDrawer
                            sqlExecution={parts.sqlExecution}
                            sqlExecutions={parts.sqlExecutions}
                          />
                        )}

                        {/* Explicit Clickable Navigation Pills */}
                        {parts.actionLinks && parts.actionLinks.length > 0 && (
                          <ActionLinksRow links={parts.actionLinks} />
                        )}

                        {/* 3-Button Feedback Bar (EntryPoint pattern) */}
                        {!isTemp && currentChatId && (
                          <div className="mt-2.5 flex items-center gap-1 border-t border-gray-200/70 pt-2 opacity-75 transition-opacity hover:opacity-100">
                            <span className="mr-1.5 text-[11px] text-gray-500">
                              Helpful?
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void submitFeedback(
                                  message.messageId,
                                  'positive'
                                )
                              }
                              aria-label="Positive feedback"
                              className={`inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                                message.feedback === 'positive'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'text-gray-400 hover:bg-emerald-50 hover:text-emerald-600'
                              }`}
                            >
                              <ThumbsUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void submitFeedback(
                                  message.messageId,
                                  'neutral'
                                )
                              }
                              aria-label="Neutral feedback"
                              className={`inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                                message.feedback === 'neutral'
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'text-gray-400 hover:bg-amber-50 hover:text-amber-600'
                              }`}
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void submitFeedback(
                                  message.messageId,
                                  'negative'
                                )
                              }
                              aria-label="Negative feedback"
                              className={`inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                                message.feedback === 'negative'
                                  ? 'bg-red-100 text-red-700'
                                  : 'text-gray-400 hover:bg-red-50 hover:text-red-600'
                              }`}
                            >
                              <ThumbsDown className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {isStreaming &&
              streamStatus &&
              Boolean(messages[messages.length - 1]?.content) && (
                <div className="flex items-center gap-2 px-1 text-xs text-blue-700">
                  <TypingDots />
                  <span className="font-medium">{streamStatus}</span>
                </div>
              )}

            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Jump to bottom floating pill */}
        {showJumpToBottom && messages.length > 0 && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="sticky bottom-2 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-md transition-colors hover:bg-blue-700"
          >
            <MoveDown className="h-3.5 w-3.5" />
            Jump to bottom
          </button>
        )}
      </div>

      {/* Live Page-Context & LLM Runtime Strip */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-gray-100 bg-gray-50 px-4 py-1.5 text-[11px]">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-gray-600">
          <Compass className="h-3.5 w-3.5 shrink-0 text-blue-600" />
          <span className="truncate">
            Context:{' '}
            <strong className="font-semibold text-gray-900">
              {contextLabel}
            </strong>
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-gray-500">
          {llmStatus.externalConfigured ? (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200"
              title={`Active LLM: ${llmStatus.provider} (${llmStatus.model})`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {llmStatus.provider === 'openai' ? 'OpenAI' : 'Gemini'} · {llmStatus.model}
            </span>
          ) : (
            <span
              className="rounded-full bg-gray-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-gray-600 ring-1 ring-gray-200"
              title="Offline deterministic Local RAG mode. To enable OpenAI custom SQL generation locally, add OPENAI_API_KEY=sk-... to .env.local and restart the dev server."
            >
              Local RAG
            </span>
          )}
          <span className="text-gray-300">·</span>
          <span>nlq_reader</span>
        </span>
      </div>

      {/* Bottom Composer */}
      <form
        onSubmit={handleFormSubmit}
        className="shrink-0 border-t border-gray-200 bg-white p-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isStreaming}
            placeholder={
              isStreaming
                ? 'Analyzing records...'
                : 'Ask a question about your students...'
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!isStreaming && input.trim()) {
                  void sendPrompt(input);
                }
              }
            }}
            className="k12-scrollbar max-h-28 min-h-[38px] flex-1 resize-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:bg-gray-50 disabled:text-gray-500"
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            aria-label="Send message"
            className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/50 disabled:cursor-not-allowed disabled:bg-blue-300"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
}
