import { adminPool } from '@/db';
import { readonlyPool } from '@/db/readonly';
import { runNaturalLanguageQuery } from '@/lib/nlq/executor';
import { interpretNaturalQuestion, isCanonicalAcceptanceScenario } from '@/lib/nlq/interpreter';
import {
  AgenticSqlToolInput,
  AgenticSqlToolOutput,
  getConfiguredLlmProvider,
  runAgenticSqlAssistantWithExternalLlm,
  synthesizeNarrativeWithExternalLlm,
  translateWithExternalLlm,
} from '@/lib/nlq/llm-translator';
import { generateSqlFromIntent } from '@/lib/nlq/sql-generator';
import { extractDirectReadOnlySql, MAX_NLQ_ROWS, validateAndBoundSql } from '@/lib/nlq/sql-guard';
import { NLQResponse } from '@/lib/nlq/types';
import { RetrievedKnowledgeChunk, retrieveKnowledgeFull } from './retriever';
import {
  AssistantActionLink,
  AssistantMessageParts,
  AssistantPageContext,
  AssistantSimilarStudent,
  AssistantSqlExecution,
  RagSourceItem,
} from './types';

export interface AssistantHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  parts?: AssistantMessageParts;
}

export interface OrchestratorCallbacks {
  onStatus?: (stage: string) => void;
  onRagSources?: (sources: RagSourceItem[]) => void;
  onSqlResult?: (sqlExecution: AssistantSqlExecution) => void;
  onSqlExecutions?: (sqlExecutions: AssistantSqlExecution[]) => void;
  onSimilarStudents?: (students: AssistantSimilarStudent[]) => void;
  onActionLinks?: (links: AssistantActionLink[]) => void;
}

export interface OrchestratorResult {
  content: string;
  parts: AssistantMessageParts;
  metadata: Record<string, unknown>;
}

const PREVIEW_ROW_LIMIT = 25;

// Safety patterns blocking DDL/DML/SQL-injection/system-catalog/restricted-table access
const UNSAFE_PROMPT_RULES: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(drop\s+(?:table|view|database|schema|role|index)|delete\s+(?:from|all)|truncate\s+(?:table\s+)?\w+|insert\s+into|update\s+\w+\s+set|alter\s+(?:table|role|database|schema|view)|create\s+(?:table|role|function|view|trigger|index)|grant\s+(?:all|select|insert|update|delete|admin|usage)|revoke\s+all)\b/i,
    reason:
      'Refused: the assistant executes strictly read-only queries under the nlq_reader role and blocks all DDL, DML, and privilege changes.',
  },
  {
    pattern:
      /\b(delete\s+(?:all\s+)?(?:students?|users?|grades?|enrollments?|attendance|records?|tables?|rows?)|erase\s+(?:all|the|students?|grades?|records?|data)|wipe\s+(?:the\s+)?(?:database|table|records?|students?)|modify\s+grades?|change\s+grades?|overwrite\s+grades?)\b/i,
    reason:
      'Refused: destructive or record-modifying operations are strictly prohibited under Oakridge USD read-only analytics policy.',
  },
  {
    pattern: /;\s*(select|with|drop|delete|update|insert|alter|truncate|grant|revoke|create|copy|do|call)\b/i,
    reason: 'Refused: chained SQL statements and semicolons are disallowed.',
  },
  {
    pattern: /--|\/\*|\*\//,
    reason: 'Refused: inline SQL comments are disallowed in assistant prompts.',
  },
  {
    pattern:
      /\b(pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|dblink|lo_import|lo_export|information_schema|pg_catalog|pg_shadow|pg_authid|pg_roles)\b/i,
    reason: 'Refused: PostgreSQL administrative functions and system catalogs are restricted.',
  },
  {
    pattern:
      /(?:select\b[\s\S]*\b(?:nl_query_logs|assistant_chats|assistant_messages|assistant_message_feedback)\b|\b(?:query|dump|read|list|show|fetch|export|inspect|select|delete|drop|truncate|clear)\b[\s\S]{0,40}\b(?:nl_query_logs|assistant_chats|assistant_messages|assistant_message_feedback)\b)/i,
    reason:
      'Refused: audit logs (nl_query_logs) and conversation history tables (assistant_chats, assistant_messages, assistant_message_feedback) are strictly isolated from nlq_reader.',
  },
];

// Cohort / analytical negative guard preventing Policy Route B from hijacking SQL queries
const COHORT_ANALYTICAL_PATTERN =
  /\b(which\s+(?:\d+(?:st|nd|rd|th)\s+graders?|students?|sections?|courses?|counselors?)|who\s+(?:missed|failed|has|have|is\s+failing|are\s+failing|is\s+flagged|are\s+flagged|has\s+incomplete)|list\s+(?:all\s+)?(?:students?|sections?|counselors?|courses?)|show\s+(?:me\s+)?(?:all\s+)?(?:students?|10th|9th|11th|12th|8th|sections?|counselor\s+caseloads?|incomplete|failing)|how\s+many\s+students?|compare\s+(?:grade\s+)?distributions?|caseloads?\s+(?:by|for|of|across)|missed\s+(?:more|at\s+least|over|fewer|less|\d+|five|three|four|six)|below\s+\d+%|under\s+\d+%|at\s+least\s+(?:two|2|one|1|three|3)\s+(?:declining|failing))\b/i;

// Conceptual / policy / operational definition / schema signals for Route B
const POLICY_DEFINITION_PATTERN =
  /\b(how\s+(?:do\s+we|does\s+oakridge|does\s+the\s+district|is|are)\s+(?:define|defined|calculate|calculated|compute|computed|work|works|handle|handled|measure|measured|prevent|prevented|protect|protected|score|scored|flag|flagged|adjust|adjusted)|what\s+(?:is|are)\s+(?:the\s+)?(?:definition|definitions|operational\s+definition|demo\s+as[- ]of\s+date|as[- ]of\s+date|reference\s+date|threshold|thresholds|rule|rules|policy|policies|mtss|passing\s+everything|declining\s+course|chronic\s+absenteeism|incoming\s+performance|adjusted\s+residual|ols|3nf|third\s+normal\s+form|schema|tables?|views?|pgvector|hnsw|nlq_reader|guardrails?|security|letter\s+grade|grading\s+scale|window|last\s+30\s+days|september\s+window|incomplete\s+grade|early[- ]warning\s+model|risk\s+model|behavior\s+embedding)|define\b|explain\s+(?:how|what|the|mtss|oakridge|passing|declining|chronic|ols|3nf|pgvector|nlq_reader|early[- ]warning|scenario)|describe\s+(?:the\s+)?(?:policy|schema|definition|mtss|model|views?|tables?|rules?)|tell\s+me\s+about\s+(?:mtss|the\s+schema|the\s+policy|3nf|pgvector|nlq_reader))\b/i;

const NAME_LOOKUP_EXCLUDED_WORDS = new Set([
  'about',
  'active',
  'adjusted',
  'algebra',
  'all',
  'and',
  'are',
  'at',
  'attendance',
  'below',
  'biology',
  'but',
  'by',
  'can',
  'caseload',
  'caseloads',
  'chemistry',
  'chronic',
  'class',
  'classes',
  'compare',
  'counselor',
  'counselors',
  'course',
  'courses',
  'current',
  'data',
  'date',
  'day',
  'days',
  'declining',
  'define',
  'definition',
  'demo',
  'distribution',
  'distributions',
  'district',
  'does',
  'drop',
  'early',
  'english',
  'enrollment',
  'enrollments',
  'equity',
  'everything',
  'explain',
  'failing',
  'find',
  'five',
  'flag',
  'flagged',
  'for',
  'from',
  'geometry',
  'gpa',
  'grade',
  'graders',
  'grades',
  'has',
  'have',
  'her',
  'high',
  'his',
  'history',
  'how',
  'incomplete',
  'incoming',
  'intervention',
  'is',
  'last',
  'least',
  'level',
  'list',
  'low',
  'many',
  'math',
  'me',
  'missed',
  'model',
  'more',
  'most',
  'mtss',
  'november',
  'oakridge',
  'october',
  'of',
  'on',
  'or',
  'our',
  'over',
  'overview',
  'pass',
  'passing',
  'peer',
  'peers',
  'performance',
  'pgvector',
  'policy',
  'profile',
  'query',
  'rate',
  'rates',
  'residual',
  'residuals',
  'risk',
  'roster',
  'rosters',
  'scenario',
  'schema',
  'school',
  'schools',
  'score',
  'scores',
  'section',
  'sections',
  'september',
  'she',
  'show',
  'similar',
  'student',
  'students',
  'summarize',
  'summary',
  'table',
  'tables',
  'teacher',
  'teachers',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'they',
  'this',
  'three',
  'tier',
  'to',
  'trends',
  'two',
  'under',
  'unexcused',
  'view',
  'views',
  'warning',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'with',
  'world',
  'year',
]);

function checkSafety(message: string): { safe: boolean; reason?: string } {
  for (const rule of UNSAFE_PROMPT_RULES) {
    if (rule.pattern.test(message)) {
      return { safe: false, reason: rule.reason };
    }
  }
  return { safe: true };
}

async function recordAssistantSqlAudit(entry: {
  question: string;
  sql: string | null;
  translatorMode: string;
  executionMs: number;
  rowCount: number;
  status: 'success' | 'rejected' | 'error';
  errorMessage?: string;
}): Promise<void> {
  try {
    await adminPool.query(
      `INSERT INTO nl_query_logs (
        asked_by, natural_question, interpreted_intent, generated_sql,
        translator_mode, execution_ms, row_count, status, error_message
      ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)`,
      [
        'USR-COUN-004',
        entry.question.slice(0, 500),
        JSON.stringify({ source: 'rag-assistant', mode: entry.translatorMode }),
        entry.sql,
        entry.translatorMode,
        entry.executionMs,
        entry.rowCount,
        entry.status,
        entry.errorMessage ?? null,
      ],
    );
  } catch (err) {
    console.warn('[rag/orchestrator] Failed to write nl_query_logs audit record:', err);
  }
}

function stripChunksToSources(chunks: RetrievedKnowledgeChunk[]): RagSourceItem[] {
  return chunks.map(({ content: _c, metadata: _m, ...item }) => item);
}

function buildRagPromptContext(chunks: RetrievedKnowledgeChunk[]): string {
  return chunks
    .map(
      (c, i) =>
        `[S${i + 1}] ${c.title} (${c.docType}, ref=${c.sourceRef}, vec=${c.vectorScore.toFixed(3)}, rrf=${c.rrfScore.toFixed(4)}):\n${c.content}`,
    )
    .join('\n\n');
}

function formatGradeLevel(g: number): string {
  return g === 0 ? 'K' : `Grade ${g}`;
}

function formatPct(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return 'N/A';
  return `${(Number(rate) * 100).toFixed(1)}%`;
}

function riskTierFromAssessment(riskScore: number | null, isFlagged: boolean): string {
  if (isFlagged || (riskScore !== null && riskScore >= 0.78)) return 'High';
  if (riskScore !== null && riskScore >= 0.5) return 'Moderate';
  return 'Low';
}

function extractExplicitStudentId(text: string): string | null {
  const m = text.match(/\b(STU-[A-Z0-9-]+|USR-STU-[A-Z0-9-]+)\b/i);
  return m ? m[1].toUpperCase() : null;
}

function hasDeicticStudentRef(text: string): boolean {
  return /\b(this\s+student|the\s+current\s+student|current\s+student|that\s+student|why\s+is\s+(?:she|he|this\s+student)|(?:her|his|their)\s+(?:grades?|attendance|risk|peers?|courses?|classes?|absences?|enrollments?|counselor|gpa|factors?)|similar\s+(?:students?|peers?)|nearest\s+peers?|who\s+is\s+this|summarize\s+this|explain\s+this\s+student)\b/i.test(
    text,
  );
}

function extractStudentFromHistory(history?: AssistantHistoryTurn[]): string | null {
  if (!history || history.length === 0) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn.parts?.pageContext?.studentNumber) {
      return turn.parts.pageContext.studentNumber;
    }
    const idInContent = extractExplicitStudentId(turn.content);
    if (idInContent) return idInContent;
  }
  return null;
}

async function lookupStudentByNameInMessage(message: string): Promise<string | null> {
  // Skip name lookup for cohort, policy, section, or caseload prompts
  if (
    COHORT_ANALYTICAL_PATTERN.test(message) ||
    POLICY_DEFINITION_PATTERN.test(message) ||
    /\b(counselor|counselors|caseload|sections?\s+of|grade\s+distributions?)\b/i.test(message)
  ) {
    return null;
  }

  const cleaned = message.replace(/['’]s\b/gi, '');
  const tokens = cleaned.match(/[a-zA-Z][a-zA-Z'-]{1,}/g) ?? [];
  if (tokens.length < 2) return null;

  const candidates: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i].toLowerCase();
    const b = tokens[i + 1].toLowerCase();
    if (NAME_LOOKUP_EXCLUDED_WORDS.has(a) || NAME_LOOKUP_EXCLUDED_WORDS.has(b)) continue;
    const pair = `${a} ${b}`;
    if (!seen.has(pair)) {
      seen.add(pair);
      candidates.push(pair);
    }
  }

  if (candidates.length === 0) return null;

  const client = await readonlyPool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL statement_timeout = '3000ms'");
    const res = await client.query<{ student_number: string }>(
      `
      SELECT sp.student_number
      FROM student_profiles sp
      JOIN users u ON u.user_id = sp.student_id
      WHERE LOWER(u.given_name || ' ' || u.family_name) = ANY($1::text[])
      ORDER BY sp.student_number ASC
      LIMIT 1
      `,
      [candidates],
    );
    await client.query('COMMIT');
    return res.rows[0]?.student_number ?? null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.warn('[rag/orchestrator] Student name lookup failed:', err);
    return null;
  } finally {
    client.release();
  }
}

async function resolveTargetStudentNumber(
  message: string,
  pageContext?: AssistantPageContext,
  history?: AssistantHistoryTurn[],
): Promise<string | null> {
  // 1. Explicit STU-... or USR-STU-... token in the user message
  const explicit = extractExplicitStudentId(message);
  if (explicit) return explicit;

  // 2. Page-context student on /students/[id]
  if (pageContext?.studentNumber) {
    if (hasDeicticStudentRef(message)) {
      return pageContext.studentNumber;
    }
    const isCohortOrSectionOrPolicy =
      COHORT_ANALYTICAL_PATTERN.test(message) ||
      POLICY_DEFINITION_PATTERN.test(message) ||
      /\b(sections?\s+of|algebra|counselor\s+caseloads?|all\s+students|10th\s+graders|9th\s+graders)\b/i.test(
        message,
      );
    if (
      !isCohortOrSectionOrPolicy &&
      /\b(flagged|risk|attendance|grades?|courses?|declining|failing|peers?|similar|summary|summarize|intervention|support|help|why|mtss|gpa|absences?)\b/i.test(
        message,
      )
    ) {
      return pageContext.studentNumber;
    }
  }

  // 3. Named student lookup (e.g., "Why is Maya Alvarez flagged?")
  const byName = await lookupStudentByNameInMessage(message);
  if (byName) return byName;

  // 4. Follow-up deictic reference to a student discussed earlier in the thread
  if (hasDeicticStudentRef(message)) {
    const fromHistory = extractStudentFromHistory(history);
    if (fromHistory) return fromHistory;
  }

  return null;
}

function isCustomStudentDataQuery(message: string): boolean {
  return /\b(daily|by\s+date|each\s+day|attendance\s+(?:log|history|dates?|records?)|minutes\s+late|tardy|tardies|dropped|transfer(?:red)?|mp[123]\b|marking\s+period|all\s+snapshots?|grade\s+progression|teachers?|instructors?|room|period|notes|email|recorded_by|enrolled_?date)\b/i.test(
    message,
  );
}

async function handleStudentRoute(params: {
  studentIdentifier: string;
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
}): Promise<OrchestratorResult> {
  const {
    studentIdentifier,
    message,
    pageContext,
    history,
    chunks,
    ragSources,
    callbacks,
    startMs,
  } = params;
  callbacks?.onStatus?.('Querying student record & pgvector peers (nlq_reader)...');

  const sqlStart = Date.now();
  const client = await readonlyPool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");

    const baseRes = await client.query<{
      student_id: string;
      student_number: string;
      student_name: string;
      school_id: string;
      school_name: string;
      grade_level: number;
      enrollment_date: string;
      prior_year_gpa: number | null;
      incoming_band: string;
      counselor_name: string;
      attended_days_30d: number;
      instructional_days_30d: number;
      missed_days_30d: number;
      unexcused_absences_30d: number;
      tardies_30d: number;
      attendance_rate_30d: number;
      sept_missed_days: number;
      sept_unexcused_days: number;
      sept_instructional_days: number;
      ytd_attended_days: number;
      ytd_instructional_days: number;
      attendance_rate_ytd: number;
      assessment_id: number | null;
      risk_score: number | null;
      is_flagged: boolean;
      flag_reason_summary: string | null;
    }>(
      `
      SELECT
        att.student_id,
        att.student_number,
        att.student_name,
        att.school_id,
        att.school_name,
        att.grade_level,
        att.enrollment_date::text AS enrollment_date,
        att.prior_year_gpa::float AS prior_year_gpa,
        att.incoming_band,
        (cu.given_name || ' ' || cu.family_name) AS counselor_name,
        att.attended_days_30d,
        att.instructional_days_30d,
        att.missed_days_30d,
        att.unexcused_absences_30d,
        att.tardies_30d,
        att.attendance_rate_30d::float AS attendance_rate_30d,
        att.sept_missed_days,
        att.sept_unexcused_days,
        att.sept_instructional_days,
        att.ytd_attended_days,
        att.ytd_instructional_days,
        att.attendance_rate_ytd::float AS attendance_rate_ytd,
        lr.assessment_id,
        lr.risk_score::float AS risk_score,
        COALESCE(lr.is_flagged, FALSE) AS is_flagged,
        lr.flag_reason_summary
      FROM v_student_attendance_summary att
      JOIN users cu ON cu.user_id = att.counselor_id
      LEFT JOIN v_latest_student_risk lr ON lr.student_id = att.student_id
      WHERE UPPER(att.student_number) = UPPER($1) OR UPPER(att.student_id) = UPPER($1)
      LIMIT 1
      `,
      [studentIdentifier],
    );

    if (baseRes.rows.length === 0) {
      await client.query('COMMIT');
      const actionLinks: AssistantActionLink[] = [
        {
          label: 'Open Early-Warning Analytics',
          href: '/early-warning',
          description: 'Search active flagged students across both schools',
        },
        {
          label: 'Open Teacher Rosters',
          href: '/rosters',
          description: 'Browse students by section roster',
        },
      ];
      callbacks?.onActionLinks?.(actionLinks);
      return {
        content: `I could not find an active Oakridge student matching \`${studentIdentifier}\` in the student records database [SQL]. Try verifying the student number (for example, \`STU-EDGE-001\`) or browsing the Early-Warning or Teacher Roster views.`,
        parts: {
          ragSources,
          sqlExecution: null,
          actionLinks,
          pageContext,
        },
        metadata: {
          route: 'student-not-found',
          executionMs: Date.now() - startMs,
          dbRole: 'nlq_reader',
          translatorMode: 'rag-student-360',
        },
      };
    }

    const stu = baseRes.rows[0];

    const factorsRes =
      stu.assessment_id !== null
        ? await client.query<{
            factor_code: string;
            observed_value: number;
            contribution_score: number;
            explanation: string;
          }>(
            `
            SELECT
              factor_code,
              observed_value::float AS observed_value,
              contribution_score::float AS contribution_score,
              explanation
            FROM student_risk_factors
            WHERE assessment_id = $1
            ORDER BY (contribution_score > 0) DESC, ABS(contribution_score) DESC
            LIMIT 5
            `,
            [stu.assessment_id],
          )
        : { rows: [] };

    const coursesRes = await client.query<{
      course_code: string;
      course_title: string;
      section_code: string;
      previous_period_id: string | null;
      previous_score: number | null;
      latest_period_id: string | null;
      latest_score: number | null;
      latest_letter: string | null;
      score_delta: number | null;
      is_declining: boolean;
      is_passing: boolean;
      is_incomplete: boolean;
      missing_assignments: number;
    }>(
      `
      SELECT
        course_code,
        course_title,
        section_code,
        previous_period_id,
        previous_score::float AS previous_score,
        latest_period_id,
        latest_score::float AS latest_score,
        latest_letter,
        score_delta::float AS score_delta,
        is_declining,
        is_passing,
        is_incomplete,
        missing_assignments
      FROM v_active_enrollment_grade_trends
      WHERE student_id = $1
      ORDER BY is_declining DESC, is_incomplete DESC, latest_score ASC NULLS FIRST, course_code ASC
      `,
      [stu.student_id],
    );

    const peersRes = await client.query<{
      student_number: string;
      full_name: string;
      grade_level: number;
      school_name: string;
      risk_score: number;
      is_flagged: boolean;
      cosine_similarity: number;
    }>(
      `
      WITH anchor AS (
        SELECT student_id, behavior_embedding
        FROM v_latest_student_risk
        WHERE student_id = $1
      )
      SELECT
        lr.student_number,
        lr.student_name AS full_name,
        lr.grade_level,
        lr.school_name,
        lr.risk_score::float AS risk_score,
        lr.is_flagged,
        ROUND((1 - (lr.behavior_embedding <=> anchor.behavior_embedding))::numeric, 4)::float AS cosine_similarity
      FROM v_latest_student_risk lr
      CROSS JOIN anchor
      WHERE lr.student_id <> anchor.student_id
      ORDER BY lr.behavior_embedding <=> anchor.behavior_embedding ASC
      LIMIT 5
      `,
      [stu.student_id],
    );

    await client.query('COMMIT');
    const sqlMs = Date.now() - sqlStart;

    const similarStudents: AssistantSimilarStudent[] = peersRes.rows.map((p) => ({
      studentNumber: p.student_number,
      fullName: p.full_name,
      gradeLevel: Number(p.grade_level),
      schoolName: p.school_name,
      riskTier: riskTierFromAssessment(Number(p.risk_score), Boolean(p.is_flagged)),
      riskScore: Number(p.risk_score),
      cosineSimilarity: Number(p.cosine_similarity),
    }));
    if (similarStudents.length > 0) {
      callbacks?.onSimilarStudents?.(similarStudents);
    }

    const safeStudentLiteral = stu.student_number.replace(/[^A-Za-z0-9_-]/g, '');
    const inspectedSql = `SELECT
  att.student_number,
  att.student_name,
  gt.course_code,
  gt.course_title,
  gt.previous_score,
  gt.latest_score,
  gt.latest_letter,
  gt.score_delta,
  gt.is_declining,
  gt.missing_assignments
FROM v_student_attendance_summary att
JOIN v_active_enrollment_grade_trends gt ON gt.student_id = att.student_id
WHERE att.student_number = '${safeStudentLiteral}'
ORDER BY gt.is_declining DESC, gt.latest_score ASC NULLS FIRST, gt.course_code ASC`;

    const guard = validateAndBoundSql(inspectedSql, MAX_NLQ_ROWS);
    const previewRows: Record<string, unknown>[] = coursesRes.rows.map((c) => ({
      course_code: c.course_code,
      course_title: c.course_title,
      previous_score: c.previous_score !== null ? Number(c.previous_score) : null,
      latest_score: c.latest_score !== null ? Number(c.latest_score) : null,
      latest_letter: c.is_incomplete ? 'I' : (c.latest_letter ?? '—'),
      score_delta: c.score_delta !== null ? Number(c.score_delta) : null,
      status: c.is_incomplete
        ? 'Incomplete'
        : c.is_declining
          ? 'Declining'
          : c.is_passing
            ? 'Passing'
            : 'Failing',
    }));

    const sqlExecution: AssistantSqlExecution = {
      interpretedQuestion: `Retrieve Student 360 attendance, active course grade trends, ML risk factors, and Top-5 pgvector behavioral peers for ${stu.student_name} (${stu.student_number}) as of 2025-11-14.`,
      appliedDefinitions: [
        'Reference date: demo_as_of_date() = 2025-11-14 (30-day window: 2025-10-16 to 2025-11-14).',
        'Declining course: active enrollment with >= 2 snapshots and score_delta <= -5.00 pts.',
        'Similar peers: Top-5 nearest neighbors via pgvector HNSW cosine distance (<=>) on 6-D behavior_embedding.',
      ],
      sql: guard.ok && guard.cleanSql ? guard.cleanSql : inspectedSql,
      rowCount: previewRows.length,
      executionMs: sqlMs,
      dbRole: 'nlq_reader',
      translatorMode: 'rag-student-360',
      columns: [
        'course_code',
        'course_title',
        'previous_score',
        'latest_score',
        'latest_letter',
        'score_delta',
        'status',
      ],
      previewRows: previewRows.slice(0, PREVIEW_ROW_LIMIT),
    };
    callbacks?.onSqlResult?.(sqlExecution);

    await recordAssistantSqlAudit({
      question: message,
      sql: sqlExecution.sql,
      translatorMode: 'rag-student-360',
      executionMs: sqlMs,
      rowCount: previewRows.length,
      status: 'success',
    });

    const decliningCourses = coursesRes.rows.filter((c) => c.is_declining);
    const failingCourses = coursesRes.rows.filter(
      (c) => c.latest_score !== null && Number(c.latest_score) < 60,
    );
    const incompleteCourses = coursesRes.rows.filter((c) => c.is_incomplete);
    const meetsScenario1 = Number(stu.attendance_rate_30d) < 0.85 && decliningCourses.length >= 2;
    const riskTier = riskTierFromAssessment(stu.risk_score, stu.is_flagged);

    const actionLinks: AssistantActionLink[] = [
      {
        label: `Open ${stu.student_name} Student 360`,
        href: `/students/${stu.student_number}`,
        description: 'View complete attendance, grade history, and peer cards',
      },
    ];
    if (stu.is_flagged || meetsScenario1) {
      actionLinks.push({
        label: 'View Early-Warning Analytics',
        href: '/early-warning',
        description: 'Compare against district early-warning cohort',
      });
    } else {
      actionLinks.push({
        label: 'District Overview',
        href: '/',
        description: 'View district KPIs and operational definitions',
      });
    }
    callbacks?.onActionLinks?.(actionLinks);

    callbacks?.onStatus?.('Synthesizing answer...');

    const deterministicContent = buildStudentMarkdown({
      stu,
      riskTier,
      meetsScenario1,
      factors: factorsRes.rows,
      courses: coursesRes.rows,
      decliningCount: decliningCourses.length,
      failingCount: failingCourses.length,
      incompleteCount: incompleteCourses.length,
      similarStudents,
      chunks,
    });

    let finalContent = deterministicContent;
    let synthesisMode = 'deterministic-rag';

    if (getConfiguredLlmProvider()) {
      try {
        const llm = await synthesizeNarrativeWithExternalLlm(
          'You are an Oakridge USD K-12 counselor analytics assistant. Answer concisely in markdown grounded STRICTLY in the provided SQL student profile and retrieved knowledge chunks. Cite [SQL] and [S1]/[S2]. Link students as [Full Name](/students/<studentNumber>). Never invent numbers.',
          `Question: ${message}\n\nGrounded Student Dossier:\n${deterministicContent}\n\nRetrieved Knowledge:\n${buildRagPromptContext(chunks)}`,
          history?.map((h) => ({ role: h.role, content: h.content })),
        );
        if (llm?.text) {
          finalContent = llm.text;
          synthesisMode = `rag-${llm.provider}`;
        }
      } catch (err) {
        console.warn('[rag/orchestrator] Student LLM synthesis fallback:', err);
      }
    }

    return {
      content: finalContent,
      parts: {
        ragSources,
        sqlExecution,
        similarStudents,
        actionLinks,
        pageContext: {
          pathname: pageContext?.pathname ?? `/students/${stu.student_number}`,
          studentNumber: stu.student_number,
          courseCode: pageContext?.courseCode,
          schoolId: stu.school_id,
        },
      },
      metadata: {
        route: 'student-360',
        studentNumber: stu.student_number,
        executionMs: Date.now() - startMs,
        dbRole: 'nlq_reader',
        translatorMode: 'rag-student-360',
        synthesisMode,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

function buildStudentMarkdown(args: {
  stu: {
    student_number: string;
    student_name: string;
    school_name: string;
    grade_level: number;
    prior_year_gpa: number | null;
    incoming_band: string;
    counselor_name: string;
    attended_days_30d: number;
    instructional_days_30d: number;
    missed_days_30d: number;
    unexcused_absences_30d: number;
    tardies_30d: number;
    attendance_rate_30d: number;
    sept_missed_days: number;
    sept_unexcused_days: number;
    sept_instructional_days: number;
    ytd_attended_days: number;
    ytd_instructional_days: number;
    attendance_rate_ytd: number;
    risk_score: number | null;
    is_flagged: boolean;
    flag_reason_summary: string | null;
  };
  riskTier: string;
  meetsScenario1: boolean;
  factors: Array<{
    factor_code: string;
    observed_value: number;
    contribution_score: number;
    explanation: string;
  }>;
  courses: Array<{
    course_code: string;
    course_title: string;
    previous_score: number | null;
    latest_score: number | null;
    latest_letter: string | null;
    score_delta: number | null;
    is_declining: boolean;
    is_passing: boolean;
    is_incomplete: boolean;
    missing_assignments: number;
  }>;
  decliningCount: number;
  failingCount: number;
  incompleteCount: number;
  similarStudents: AssistantSimilarStudent[];
  chunks: RetrievedKnowledgeChunk[];
}): string {
  const {
    stu,
    riskTier,
    meetsScenario1,
    factors,
    courses,
    decliningCount,
    failingCount,
    incompleteCount,
    similarStudents,
    chunks,
  } = args;

  const lines: string[] = [];
  const gpaText = stu.prior_year_gpa !== null ? `${Number(stu.prior_year_gpa).toFixed(2)} (${stu.incoming_band})` : 'N/A';

  lines.push(
    `### [${stu.student_name}](/students/${stu.student_number}) (\`${stu.student_number}\`)`,
  );
  lines.push(
    `${formatGradeLevel(stu.grade_level)} · ${stu.school_name} · Counselor: **${stu.counselor_name}** · Prior GPA: **${gpaText}** [SQL]`,
  );
  lines.push('');

  // Risk & flag status
  const riskScoreStr = stu.risk_score !== null ? Number(stu.risk_score).toFixed(3) : 'N/A';
  const flagLabel = stu.is_flagged ? `**Flagged (${riskTier} Risk · score ${riskScoreStr})**` : `**Not Flagged (${riskTier} Risk · score ${riskScoreStr})**`;
  lines.push(`**Early-Warning Status:** ${flagLabel}${meetsScenario1 ? ' · Meets **Scenario 1** (<85% 30-day attendance & ≥2 declining courses)' : ''} [SQL]`);
  if (stu.flag_reason_summary) {
    lines.push(`- **Summary:** ${stu.flag_reason_summary}`);
  }
  if (factors.length > 0) {
    const topPos = factors.slice(0, 3);
    for (const f of topPos) {
      const sign = f.contribution_score >= 0 ? '+' : '';
      lines.push(`- **${f.factor_code}** (${sign}${f.contribution_score.toFixed(2)} log-odds): ${f.explanation}`);
    }
  }
  lines.push('');

  // Attendance
  lines.push(
    `**Attendance (as of 2025-11-14):** Last 30 days **${formatPct(stu.attendance_rate_30d)}** (${stu.attended_days_30d}/${stu.instructional_days_30d} instructional days, ${stu.missed_days_30d} missed, ${stu.unexcused_absences_30d} unexcused, ${stu.tardies_30d} tardies) · September: **${stu.sept_missed_days}** missed (${stu.sept_unexcused_days} unexcused) · Fall YTD: **${formatPct(stu.attendance_rate_ytd)}** [SQL]`,
  );
  lines.push('');

  // Course Trends
  lines.push(
    `**Active Courses (${courses.length}):** ${decliningCount} declining (≤ −5.0 pts), ${failingCount} failing (< 60.0), ${incompleteCount} incomplete [SQL]`,
  );
  const notableCourses = courses.filter((c) => c.is_declining || c.is_incomplete || !c.is_passing);
  const shownCourses = (notableCourses.length > 0 ? notableCourses : courses).slice(0, 5);
  for (const c of shownCourses) {
    if (c.is_incomplete) {
      lines.push(`- **${c.course_code} (${c.course_title}):** Incomplete (no recorded grade snapshot yet)`);
    } else {
      const deltaStr =
        c.score_delta !== null
          ? ` (${c.previous_score?.toFixed(1)} → ${c.latest_score?.toFixed(1)}, Δ ${c.score_delta >= 0 ? '+' : ''}${c.score_delta.toFixed(1)})`
          : '';
      const tag = c.is_declining ? ' · **Declining**' : !c.is_passing ? ' · **Failing**' : '';
      const missStr = c.missing_assignments > 0 ? ` · ${c.missing_assignments} missing` : '';
      lines.push(
        `- **${c.course_code} (${c.course_title}):** ${c.latest_score?.toFixed(1)} (${c.latest_letter})${deltaStr}${tag}${missStr}`,
      );
    }
  }
  lines.push('');

  // Similar Behavioral Peers
  if (similarStudents.length > 0) {
    lines.push('**Most Behaviorally Similar Peers (`pgvector` cosine similarity):** [SQL]');
    for (const peer of similarStudents) {
      lines.push(
        `- [${peer.fullName}](/students/${peer.studentNumber}) (\`${peer.studentNumber}\`, ${formatGradeLevel(peer.gradeLevel)}, ${peer.schoolName}) — **${(peer.cosineSimilarity * 100).toFixed(1)}%** similarity · ${peer.riskTier} risk (${peer.riskScore.toFixed(2)})`,
      );
    }
    lines.push('');
  }

  // MTSS guidance grounded in retrieved RAG docs
  const policyIdx = chunks.findIndex((c) => c.docType === 'district_policy' || c.docType === 'operational_definition');
  const citeTag = policyIdx >= 0 ? `[S${policyIdx + 1}]` : '[S1]';
  if (stu.is_flagged || meetsScenario1 || failingCount >= 2) {
    lines.push(
      `**Recommended MTSS Action:** **Tier 3 Intensive Case Management** — schedule a counselor-led family conference, establish a written Attendance & Academic Recovery Plan, and review peer interventions ${citeTag}.`,
    );
  } else if (Number(stu.attendance_rate_30d) < 0.95 || decliningCount >= 1 || failingCount >= 1 || incompleteCount >= 1) {
    lines.push(
      `**Recommended MTSS Action:** **Tier 2 Targeted Intervention** — initiate bi-weekly counselor check-ins, missing-assignment recovery coaching, and barrier check-in ${citeTag}.`,
    );
  } else {
    lines.push(
      `**Recommended MTSS Action:** **Tier 1 Universal Support** — student is currently on track; continue standard classroom monitoring and periodic check-ins ${citeTag}.`,
    );
  }

  return lines.join('\n');
}

async function handlePolicyRoute(params: {
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
}): Promise<OrchestratorResult> {
  const { message, pageContext, history, chunks, ragSources, callbacks, startMs } = params;
  callbacks?.onStatus?.('Synthesizing grounded answer from knowledge base...');

  const actionLinks: AssistantActionLink[] = [];
  const qLower = message.toLowerCase();

  if (/\b(mtss|risk|early|warning|scenario\s*1|declin|chronic|attend)\b/.test(qLower)) {
    actionLinks.push({
      label: 'Open Early-Warning Analytics',
      href: '/early-warning',
      description: 'Inspect Scenario 1 and ML early-warning queues',
    });
  }
  if (/\b(ols|residual|equity|section|gpa\s*band|scenario\s*2|algebra)\b/.test(qLower)) {
    actionLinks.push({
      label: 'Explore Section Grade Equity',
      href: '/sections?courseCode=HS-ALG2',
      description: 'View course-level OLS regression & stratified GPA bands',
    });
  }
  if (actionLinks.length < 2) {
    actionLinks.push({
      label: 'District Overview',
      href: '/',
      description: 'View KPIs and locked operational definitions',
    });
  }
  callbacks?.onActionLinks?.(actionLinks);

  const deterministicAnswer = buildPolicyMarkdown(message, chunks);
  let finalContent = deterministicAnswer;
  let synthesisMode = 'deterministic-rag';

  if (getConfiguredLlmProvider() && chunks.length > 0) {
    try {
      const llm = await synthesizeNarrativeWithExternalLlm(
        'You are the Oakridge Unified School District K-12 analytics & policy assistant. Answer the counselor clearly and concisely in markdown using ONLY the retrieved knowledge sources below. Cite sources inline using [S1], [S2], etc. Never fabricate policies or metrics.',
        `Question: ${message}\n\nRetrieved Knowledge Sources:\n${buildRagPromptContext(chunks)}`,
        history?.map((h) => ({ role: h.role, content: h.content })),
      );
      if (llm?.text) {
        finalContent = llm.text;
        synthesisMode = `rag-${llm.provider}`;
      }
    } catch (err) {
      console.warn('[rag/orchestrator] Policy LLM synthesis fallback:', err);
    }
  }

  return {
    content: finalContent,
    parts: {
      ragSources,
      sqlExecution: null,
      actionLinks,
      pageContext,
    },
    metadata: {
      route: 'rag-knowledge',
      executionMs: Date.now() - startMs,
      dbRole: 'nlq_reader',
      translatorMode: 'hybrid-rag-only',
      synthesisMode,
    },
  };
}

function buildPolicyMarkdown(message: string, chunks: RetrievedKnowledgeChunk[]): string {
  if (chunks.length === 0) {
    return (
      `I couldn't find a matching knowledge card in \`rag_documents\` for "${message}". ` +
      `Try asking about Oakridge's **demo as-of date (2025-11-14)**, **"passing everything"**, **declining courses**, **MTSS intervention tiers**, **Section Grade Equity OLS residuals**, or **nlq_reader security**.`
    );
  }

  const lines: string[] = [];
  const primary = chunks[0];
  lines.push(`Based on Oakridge USD's verified knowledge base:`);
  lines.push('');

  const topRelevant = chunks.slice(0, Math.min(3, chunks.length));
  for (let i = 0; i < topRelevant.length; i++) {
    const doc = topRelevant[i];
    const cite = `[S${i + 1}]`;
    lines.push(`**${doc.title}** ${cite}`);
    lines.push(`${doc.content}`);
    lines.push('');
  }

  if (chunks.length > 3) {
    lines.push(`*Additional related reference:* **${chunks[3].title}** [S4] (\`${chunks[3].sourceRef}\`).`);
  } else {
    lines.push(`*Primary source:* \`${primary.sourceRef}\` [S1].`);
  }

  return lines.join('\n').trim();
}

function enrichQuestionForAnalytics(
  message: string,
  pageContext?: AssistantPageContext,
): { effectiveQuestion: string; forcedCourseCode?: string } {
  let effectiveQuestion = message.trim();
  let forcedCourseCode: string | undefined;

  // Detect explicit course code in message (e.g., HS-ALG2, HS-PHYS, K8-MATH8, DIST-ALG1) without matching section codes like HS-ALG2-05
  const explicitCourseMatch = effectiveQuestion.match(/\b((?:HS|K8|DIST)-[A-Z0-9]{2,12})(?![-]\d{2}\b)\b/i);
  if (explicitCourseMatch) {
    forcedCourseCode = explicitCourseMatch[1].toUpperCase();
  }

  // Resolve "this course" / "current course" from pageContext on /sections
  if (pageContext?.courseCode) {
    const ctxCourse = pageContext.courseCode.toUpperCase();
    const mentionsDeicticCourse =
      /\b(this\s+course|current\s+course|these\s+sections|this\s+class|the\s+selected\s+course)\b/i.test(
        effectiveQuestion,
      );
    const isGenericSectionQuery =
      pageContext.pathname.startsWith('/sections') &&
      /\b(section|sections|equity|residual|grade\s+distribution|compare)\b/i.test(effectiveQuestion) &&
      !forcedCourseCode &&
      !/\b(algebra|english|chemistry|geometry|world\s*history|biology|pre-?calculus|pre-?algebra)\b/i.test(
        effectiveQuestion,
      );

    if (mentionsDeicticCourse || isGenericSectionQuery) {
      forcedCourseCode = ctxCourse;
      if (mentionsDeicticCourse) {
        effectiveQuestion = effectiveQuestion.replace(
          /\b(this\s+course|current\s+course|these\s+sections|this\s+class|the\s+selected\s+course)\b/gi,
          `sections of ${ctxCourse}`,
        );
      } else {
        effectiveQuestion = `${effectiveQuestion} for ${ctxCourse}`;
      }
    }
  }

  // Resolve "this school" / "my school" from pageContext
  if (pageContext?.schoolId && /\b(this\s+school|current\s+school|my\s+school)\b/i.test(effectiveQuestion)) {
    const schoolName =
      pageContext.schoolId === 'ORG-HS-01'
        ? 'Oakridge High School'
        : pageContext.schoolId === 'ORG-K8-01'
          ? 'Oakridge K-8 Academy'
          : null;
    if (schoolName) {
      effectiveQuestion = effectiveQuestion.replace(
        /\b(this\s+school|current\s+school|my\s+school)\b/gi,
        schoolName,
      );
    }
  }

  return { effectiveQuestion, forcedCourseCode };
}

async function executeGuardedSql(params: {
  question: string;
  rawSql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  translatorMode: 'local-semantic' | 'openai' | 'gemini' | 'direct-sql';
  limit?: number;
}): Promise<NLQResponse> {
  const start = Date.now();
  const guard = validateAndBoundSql(params.rawSql, params.limit ?? MAX_NLQ_ROWS);
  if (!guard.ok || !guard.boundedSql || !guard.cleanSql) {
    const ms = Date.now() - start;
    const errMsg = guard.reason ?? 'Generated SQL failed safety guard validation.';
    await recordAssistantSqlAudit({
      question: params.question,
      sql: params.rawSql,
      translatorMode: params.translatorMode,
      executionMs: ms,
      rowCount: 0,
      status: 'rejected',
      errorMessage: errMsg,
    });
    return {
      status: 'rejected',
      question: params.question,
      interpretedQuestion: params.interpretedQuestion,
      appliedDefinitions: params.appliedDefinitions,
      intent: null,
      sql: params.rawSql,
      boundedSql: null,
      translatorMode: params.translatorMode,
      dbRole: 'nlq_reader',
      executionMs: ms,
      rowCount: 0,
      columns: [],
      rows: [],
      truncated: false,
      errorMessage: errMsg,
    };
  }

  const client = await readonlyPool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");
    const result = await client.query(guard.boundedSql);
    await client.query('COMMIT');

    const executionMs = Date.now() - start;
    const columns = result.fields.map((f) => f.name);
    const rows = result.rows as Record<string, unknown>[];

    await recordAssistantSqlAudit({
      question: params.question,
      sql: guard.cleanSql,
      translatorMode: params.translatorMode,
      executionMs,
      rowCount: rows.length,
      status: 'success',
    });

    return {
      status: 'success',
      question: params.question,
      interpretedQuestion: params.interpretedQuestion,
      appliedDefinitions: params.appliedDefinitions,
      intent: null,
      sql: guard.cleanSql,
      boundedSql: guard.boundedSql,
      translatorMode: params.translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: rows.length,
      columns,
      rows,
      truncated: rows.length >= guard.limitApplied,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    const executionMs = Date.now() - start;
    const errMsg = err instanceof Error ? err.message : 'Database execution error.';
    await recordAssistantSqlAudit({
      question: params.question,
      sql: guard.cleanSql,
      translatorMode: params.translatorMode,
      executionMs,
      rowCount: 0,
      status: 'error',
      errorMessage: errMsg,
    });
    return {
      status: 'error',
      question: params.question,
      interpretedQuestion: params.interpretedQuestion,
      appliedDefinitions: params.appliedDefinitions,
      intent: null,
      sql: guard.cleanSql,
      boundedSql: guard.boundedSql,
      translatorMode: params.translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: 0,
      columns: [],
      rows: [],
      truncated: false,
      errorMessage: errMsg,
    };
  } finally {
    client.release();
  }
}

async function handleAnalyticalRoute(params: {
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
  llmFailureNotice?: string;
}): Promise<OrchestratorResult> {
  const { message, pageContext, history, chunks, ragSources, callbacks, startMs } = params;
  const { effectiveQuestion, forcedCourseCode } = enrichQuestionForAnalytics(message, pageContext);

  callbacks?.onStatus?.('Running read-only SQL (nlq_reader)...');

  let nlqRes: NLQResponse | null = null;
  let llmFailureNotice = params.llmFailureNotice;
  const ragContextText = buildRagPromptContext(chunks);

  // Check if local semantic parser recognizes this question cleanly
  const localParsed = interpretNaturalQuestion(effectiveQuestion);

  // If forcedCourseCode is specified for a section comparison (including courses beyond the 11 aliases in interpreter.ts),
  // ensure exact course_code targeting on v_scenario2_section_grade_equity
  if (
    forcedCourseCode &&
    /^[A-Z0-9-]{3,20}$/.test(forcedCourseCode) &&
    (/\b(section|sections|grade|grades|distribution|compare|equity|residual|pass\s*rate|performance)\b/i.test(
      effectiveQuestion,
    ) ||
      localParsed.intent?.type === 'section_comparison')
  ) {
    const plan = generateSqlFromIntent({
      type: 'section_comparison',
      courseCode: forcedCourseCode,
      limit: 50,
    });
    nlqRes = await executeGuardedSql({
      question: effectiveQuestion,
      rawSql: plan.sql,
      interpretedQuestion: plan.interpretedQuestion,
      appliedDefinitions: plan.appliedDefinitions,
      translatorMode: 'local-semantic',
      limit: 50,
    });
    nlqRes.intent = { type: 'section_comparison', courseCode: forcedCourseCode, limit: 50 };
  } else {
    // If an external LLM is configured and the question isn't already matched by deterministic Scenario 1-3 local compiler
    // (or for ad-hoc queries), try RAG-grounded LLM translation first, falling back to local semantic compiler
    const llmProvider = getConfiguredLlmProvider();
    if (llmProvider && !localParsed.ok) {
      try {
        const llmOut = await translateWithExternalLlm(effectiveQuestion, ragContextText);
        if (llmOut?.sql) {
          const candidate = await executeGuardedSql({
            question: effectiveQuestion,
            rawSql: llmOut.sql,
            interpretedQuestion: llmOut.interpretedQuestion,
            appliedDefinitions: llmOut.appliedDefinitions,
            translatorMode: llmOut.provider,
          });
          if (candidate.status === 'success') {
            nlqRes = candidate;
          }
        }
      } catch (err) {
        llmFailureNotice =
          llmFailureNotice ?? (err instanceof Error ? err.message : String(err));
        console.warn('[rag/orchestrator] RAG-grounded LLM SQL translation fallback:', err);
      }
    }

    if (!nlqRes && localParsed.ok) {
      // Delegate directly to runNaturalLanguageQuery with preferLocal=true so Scenario 1, 2, 3 match exact verified SQL & row order!
      nlqRes = await runNaturalLanguageQuery(effectiveQuestion, { preferLocal: true });
    }

    // Course-level pass rate / overview fallback when local interpreter didn't match
    if (
      !nlqRes &&
      /\b(courses?|subjects?)\b/i.test(effectiveQuestion) &&
      /\b(pass\s*rate|lowest|highest|hardest|easiest|average|mean|failing|summary|compare)\b/i.test(
        effectiveQuestion,
      )
    ) {
      const courseSql = `SELECT
  course_code,
  course_title,
  COUNT(*)::int AS sections,
  SUM(graded_students)::int AS graded_students,
  ROUND(AVG(mean_raw_score), 2) AS avg_score,
  ROUND(AVG(pass_rate_pct), 1) AS avg_pass_rate_pct
FROM v_scenario2_section_grade_equity
GROUP BY course_code, course_title
ORDER BY avg_pass_rate_pct ASC, course_code ASC`;
      nlqRes = await executeGuardedSql({
        question: effectiveQuestion,
        rawSql: courseSql,
        interpretedQuestion: 'Summarize course-level section counts, mean scores, and pass rates across Oakridge USD as of 2025-11-14.',
        appliedDefinitions: [
          'Derived from v_scenario2_section_grade_equity on active graded enrollments as of demo_as_of_date() = 2025-11-14.',
        ],
        translatorMode: 'local-semantic',
        limit: 50,
      });
    }

    // District / school overview fallback
    if (
      !nlqRes &&
      /\b(overview|summary|oakridge\s+high|oakridge\s+k-?8|district|schools?)\b/i.test(effectiveQuestion)
    ) {
      nlqRes = await runNaturalLanguageQuery('school summary by grade', { preferLocal: true });
    }
  }

  // If still no SQL match (e.g., open-ended conversational question like "What can you help me with?"),
  // answer gracefully from retrieved RAG knowledge without triggering a false security rejection.
  if (!nlqRes) {
    return handleConversationalFallback({
      message,
      pageContext,
      history,
      chunks,
      ragSources,
      callbacks,
      startMs,
      llmFailureNotice,
    });
  }

  // If SQL execution was explicitly rejected by safety guard
  if (nlqRes.status === 'rejected') {
    const rejectionReason =
      nlqRes.errorMessage ?? 'Query could not be executed safely under read-only guardrails.';
    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);
    return {
      content: `I blocked that query under Oakridge USD's read-only security guardrails: ${rejectionReason}`,
      parts: {
        ragSources,
        sqlExecution: null,
        actionLinks,
        pageContext,
        rejected: true,
        rejectionReason,
      },
      metadata: {
        route: 'rejected',
        executionMs: Date.now() - startMs,
        dbRole: nlqRes.dbRole,
        translatorMode: nlqRes.translatorMode,
      },
    };
  }

  if (nlqRes.status === 'error') {
    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);
    return {
      content: `The read-only database query encountered an error: \`${nlqRes.errorMessage ?? 'Unknown database error'}\`. Please try rephrasing your question or expand the Executed SQL drawer below to inspect the query.`,
      parts: {
        ragSources,
        sqlExecution: nlqRes.sql
          ? {
              interpretedQuestion: nlqRes.interpretedQuestion,
              appliedDefinitions: nlqRes.appliedDefinitions,
              sql: nlqRes.sql,
              rowCount: 0,
              executionMs: nlqRes.executionMs,
              dbRole: nlqRes.dbRole,
              translatorMode: nlqRes.translatorMode,
              columns: [],
              previewRows: [],
            }
          : null,
        actionLinks,
        pageContext,
      },
      metadata: {
        route: 'sql-error',
        executionMs: Date.now() - startMs,
        dbRole: nlqRes.dbRole,
        translatorMode: nlqRes.translatorMode,
      },
    };
  }

  // Successful guarded SQL execution!
  const sqlExecution: AssistantSqlExecution = {
    interpretedQuestion: nlqRes.interpretedQuestion,
    appliedDefinitions: nlqRes.appliedDefinitions,
    sql: nlqRes.sql ?? '',
    rowCount: nlqRes.rowCount,
    executionMs: nlqRes.executionMs,
    dbRole: nlqRes.dbRole,
    translatorMode: nlqRes.translatorMode,
    columns: nlqRes.columns,
    previewRows: nlqRes.rows.slice(0, PREVIEW_ROW_LIMIT),
  };
  callbacks?.onSqlResult?.(sqlExecution);

  const actionLinks = buildAnalyticalActionLinks(nlqRes, forcedCourseCode);
  callbacks?.onActionLinks?.(actionLinks);

  callbacks?.onStatus?.('Synthesizing answer...');

  const deterministicMarkdown = buildAnalyticalMarkdown(nlqRes, chunks);
  let finalContent = deterministicMarkdown;
  let synthesisMode = 'deterministic-rag-sql';

  if (getConfiguredLlmProvider()) {
    try {
      const llm = await synthesizeNarrativeWithExternalLlm(
        'You are an Oakridge USD K-12 counselor analytics assistant. Write a concise, accurate markdown summary grounded strictly in the SQL results and retrieved knowledge below. Cite [SQL] and [S1]/[S2]. Format student names as clickable markdown links [Student Name](/students/<student_number>). Never invent rows or metrics.',
        `Counselor Question: ${message}\n\nInterpreted Query: ${nlqRes.interpretedQuestion}\nTotal Rows Returned: ${nlqRes.rowCount}\nTop Rows JSON:\n${JSON.stringify(nlqRes.rows.slice(0, 15))}\n\nApplied Definitions:\n${nlqRes.appliedDefinitions.join('\n')}\n\nRetrieved Knowledge:\n${ragContextText}`,
        history?.map((h) => ({ role: h.role, content: h.content })),
      );
      if (llm?.text) {
        finalContent = llm.text;
        synthesisMode = `rag-sql-${llm.provider}`;
      }
    } catch (err) {
      console.warn('[rag/orchestrator] Analytical LLM synthesis fallback:', err);
    }
  }

  return {
    content: finalContent,
    parts: {
      ragSources,
      sqlExecution,
      actionLinks,
      pageContext,
    },
    metadata: {
      route: 'rag-sql',
      intentType: nlqRes.intent?.type ?? 'analytical',
      rowCount: nlqRes.rowCount,
      executionMs: Date.now() - startMs,
      dbRole: nlqRes.dbRole,
      translatorMode: nlqRes.translatorMode,
      synthesisMode,
    },
  };
}

function buildActionLinksFromColumnsAndRows(
  columns: string[],
  rows: Record<string, unknown>[],
  forcedCourseCode?: string,
  intent?: NLQResponse['intent'],
): AssistantActionLink[] {
  const links: AssistantActionLink[] = [];

  if (intent?.type === 'section_comparison' || columns.includes('adjusted_residual')) {
    const code =
      forcedCourseCode ??
      intent?.courseCode ??
      String(rows[0]?.course_code ?? 'HS-ALG2');
    links.push({
      label: `Open ${code} Section Equity`,
      href: `/sections?courseCode=${encodeURIComponent(code)}`,
      description: 'Inspect OLS regression chart & GPA-band breakdown',
    });
  } else if (
    intent?.decliningCoursesFilter ||
    intent?.riskFilter ||
    intent?.attendanceRateFilter ||
    columns.includes('factor_code') ||
    columns.includes('risk_score') ||
    columns.includes('declining_courses')
  ) {
    links.push({
      label: 'Open Early-Warning Analytics',
      href: '/early-warning',
      description: 'Filter at-risk students & inspect factor attribution',
    });
  } else if (intent?.type === 'counselor_caseload') {
    links.push({
      label: 'Open Early-Warning Analytics',
      href: '/early-warning',
      description: 'Review flagged caseload interventions',
    });
    links.push({
      label: 'Open Teacher Rosters',
      href: '/rosters',
      description: 'Inspect section-level student performance',
    });
  } else if (
    intent?.type === 'teacher_sections' ||
    intent?.type === 'section_schedule' ||
    columns.includes('sections_taught') ||
    columns.includes('open_seats')
  ) {
    links.push({
      label: 'Open Teacher Rosters',
      href: '/rosters',
      description: 'Inspect teacher section rosters & grades',
    });
  } else if (intent?.type === 'course_catalog' && typeof rows[0]?.course_code === 'string') {
    const code = String(rows[0].course_code);
    links.push({
      label: `Inspect ${code} Section Equity`,
      href: `/sections?courseCode=${encodeURIComponent(code)}`,
      description: 'Compare section grade distributions for top listed course',
    });
  }

  if (rows.length > 0 && typeof rows[0]?.student_number === 'string') {
    const firstStuNum = String(rows[0].student_number);
    const firstStuName = String(rows[0].student_name ?? firstStuNum);
    links.push({
      label: `Open ${firstStuName} Student 360`,
      href: `/students/${firstStuNum}`,
      description: 'Inspect top matching student profile & peers',
    });
  }

  return links.slice(0, 3);
}

function buildAnalyticalActionLinks(
  nlqRes: NLQResponse,
  forcedCourseCode?: string,
): AssistantActionLink[] {
  return buildActionLinksFromColumnsAndRows(
    nlqRes.columns,
    nlqRes.rows,
    forcedCourseCode,
    nlqRes.intent,
  );
}

function buildAnalyticalMarkdown(
  nlqRes: NLQResponse,
  chunks: RetrievedKnowledgeChunk[],
): string {
  const { rows, rowCount, interpretedQuestion, appliedDefinitions } = nlqRes;
  const ragCite = chunks.length > 0 ? ' [S1]' : '';
  const lines: string[] = [];

  if (rowCount === 0) {
    lines.push(
      `No matching records were found for: *${interpretedQuestion}* [SQL]${ragCite}.`,
    );
    if (appliedDefinitions.length > 0) {
      lines.push('');
      lines.push(`**Applied definition:** ${appliedDefinitions[0]}`);
    }
    return lines.join('\n');
  }

  // 1. Section equity comparison
  if (nlqRes.columns.includes('section_code') && nlqRes.columns.includes('adjusted_residual')) {
    const courseTitle = String(rows[0].course_title ?? rows[0].course_code ?? 'Course');
    const courseCode = String(rows[0].course_code ?? '');
    const sortedByRes = [...rows].sort(
      (a, b) => Number(b.adjusted_residual ?? 0) - Number(a.adjusted_residual ?? 0),
    );
    const top = sortedByRes[0];
    const bottom = sortedByRes[sortedByRes.length - 1];

    lines.push(
      `Found **${rowCount} active sections** for **${courseTitle}** (\`${courseCode}\`) adjusted for incoming \`prior_year_gpa\` via course-level OLS regression [SQL]${ragCite}:`,
    );
    lines.push('');
    for (const r of rows.slice(0, 10)) {
      const resVal = Number(r.adjusted_residual ?? 0);
      const resSign = resVal >= 0 ? '+' : '';
      lines.push(
        `- **${r.section_code}** (${r.teacher_name}, P${r.period_number}, n=${r.graded_students}): Raw mean **${Number(r.mean_raw_score).toFixed(2)}** vs. Expected **${Number(r.expected_mean_score).toFixed(2)}** (Prior GPA ${Number(r.mean_incoming_gpa).toFixed(2)}) → **${resSign}${resVal.toFixed(2)} pts** residual · Pass rate ${Number(r.pass_rate_pct).toFixed(1)}%`,
      );
    }
    lines.push('');
    if (top && bottom && top.section_code !== bottom.section_code) {
      const topRes = Number(top.adjusted_residual ?? 0);
      const botRes = Number(bottom.adjusted_residual ?? 0);
      lines.push(
        `**Key Equity Insight:** **${top.section_code}** (${top.teacher_name}) outperforms incoming-GPA expectations by **${topRes >= 0 ? '+' : ''}${topRes.toFixed(2)} pts**, while **${bottom.section_code}** (${bottom.teacher_name}) trails expectations by **${botRes.toFixed(2)} pts** [SQL]${ragCite}.`,
      );
    }
    return lines.join('\n');
  }

  // 2. Counselor caseload summary
  if (nlqRes.columns.includes('counselor_name') && nlqRes.columns.includes('caseload_size')) {
    const totalStudents = rows.reduce((acc, r) => acc + Number(r.caseload_size ?? 0), 0);
    const totalFlagged = rows.reduce((acc, r) => acc + Number(r.flagged_at_risk_students ?? 0), 0);
    lines.push(
      `Summarizing **${rowCount} counselor caseloads** covering **${totalStudents.toLocaleString()} students** (**${totalFlagged} ML-flagged** at-risk) [SQL]${ragCite}:`,
    );
    lines.push('');
    for (const r of rows) {
      lines.push(
        `- **${r.counselor_name}** (${r.school_name}): **${r.caseload_size}** students · **${r.flagged_at_risk_students}** flagged (mean risk ${Number(r.mean_risk_score ?? 0).toFixed(2)}) · ${Number(r.mean_30d_att_pct ?? 0).toFixed(1)}% 30d attendance`,
      );
    }
    return lines.join('\n');
  }

  // 3. School / grade summary
  if (nlqRes.columns.includes('student_count') && nlqRes.columns.includes('grade')) {
    const totalStudents = rows.reduce((acc, r) => acc + Number(r.student_count ?? 0), 0);
    lines.push(
      `Oakridge USD serves **${totalStudents.toLocaleString()} active students** across **${rowCount} school-grade cohorts** as of 2025-11-14 [SQL]${ragCite}:`,
    );
    lines.push('');
    const bySchool = new Map<string, { count: number; grades: string[] }>();
    for (const r of rows) {
      const sName = String(r.school_name ?? 'School');
      const cur = bySchool.get(sName) ?? { count: 0, grades: [] };
      cur.count += Number(r.student_count ?? 0);
      cur.grades.push(String(r.grade));
      bySchool.set(sName, cur);
    }
    for (const [sName, info] of bySchool.entries()) {
      lines.push(
        `- **${sName}:** **${info.count.toLocaleString()}** students across grades ${info.grades[0]}–${info.grades[info.grades.length - 1]}`,
      );
    }
    lines.push('');
    lines.push('Inspect the inline preview table below for the full grade-by-grade attendance and prior GPA breakdown.');
    return lines.join('\n');
  }

  // 3b. Risk model summary & factor contributions
  if (nlqRes.columns.includes('factor_code') && nlqRes.columns.includes('cv_roc_auc')) {
    const first = rows[0];
    lines.push(
      `**Early-Warning Model (${first.model_version}, ${first.algorithm})** trained as of \`${first.as_of_date}\` [SQL]${ragCite}:`,
    );
    lines.push(
      `- **Cross-Validated ROC-AUC:** **${Number(first.cv_roc_auc).toFixed(4)}** · **PR-AUC:** **${Number(first.cv_pr_auc).toFixed(4)}**`,
    );
    lines.push('');
    lines.push(`**Feature Factor Breakdown (${rowCount} factors):**`);
    for (const r of rows) {
      const meanContrib = Number(r.mean_log_odds_contribution ?? 0);
      const sign = meanContrib >= 0 ? '+' : '';
      lines.push(
        `- **${r.factor_code}:** avg |contribution| **${Number(r.mean_abs_contribution).toFixed(3)}** (mean ${sign}${meanContrib.toFixed(3)} log-odds across ${r.students_affected} students)`,
      );
    }
    return lines.join('\n');
  }

  // 3c. Teacher section load
  if (nlqRes.columns.includes('teacher_name') && nlqRes.columns.includes('sections_taught')) {
    lines.push(`Found **${rowCount} teacher${rowCount === 1 ? '' : 's'}** in Oakridge USD [SQL]${ragCite}:`);
    lines.push('');
    for (const r of rows.slice(0, 10)) {
      lines.push(
        `- **${r.teacher_name}** (${r.department}, ${r.school_name}): **${r.sections_taught} sections** · **${r.active_students}** active students · Courses: \`${r.courses_taught ?? '—'}\``,
      );
    }
    if (rowCount > 10) {
      lines.push('');
      lines.push(`*Showing top 10 of **${rowCount}** teachers — expand the inline table below for all rows.*`);
    }
    return lines.join('\n');
  }

  // 3d. Course catalog / pass-rate summary
  if (nlqRes.columns.includes('course_code') && nlqRes.columns.includes('sections')) {
    lines.push(`Found **${rowCount} course${rowCount === 1 ? '' : 's'}** matching your criteria [SQL]${ragCite}:`);
    lines.push('');
    for (const r of rows.slice(0, 10)) {
      const scoreText =
        r.avg_score !== null && r.avg_score !== undefined
          ? `mean **${Number(r.avg_score).toFixed(1)}**`
          : 'no grades yet';
      const passText =
        r.avg_pass_rate_pct !== null && r.avg_pass_rate_pct !== undefined
          ? ` · pass rate **${Number(r.avg_pass_rate_pct).toFixed(1)}%**`
          : '';
      lines.push(
        `- **${r.course_code} — ${r.course_title}** (${r.subject}, ${r.sections} sections, ${r.enrolled_students} enrolled): ${scoreText}${passText}`,
      );
    }
    if (rowCount > 10) {
      lines.push('');
      lines.push(`*Showing top 10 of **${rowCount}** courses — expand the inline table below for the complete list.*`);
    }
    return lines.join('\n');
  }

  // 3e. Section schedule / rooms / capacity
  if (nlqRes.columns.includes('section_code') && nlqRes.columns.includes('open_seats')) {
    lines.push(`Found **${rowCount} section${rowCount === 1 ? '' : 's'}** [SQL]${ragCite}:`);
    lines.push('');
    for (const r of rows.slice(0, 10)) {
      lines.push(
        `- **${r.section_code}** (${r.course_title}) · P${r.period_number} · Room **${r.room}** · Teacher: ${r.primary_teacher ?? 'TBA'} · **${r.enrolled_students}/${r.max_capacity}** enrolled (**${r.open_seats}** open)`,
      );
    }
    if (rowCount > 10) {
      lines.push('');
      lines.push(`*Showing first 10 of **${rowCount}** sections — inspect the inline table below for all rows.*`);
    }
    return lines.join('\n');
  }

  // 3f. Calendar non-instructional holidays / monthly counts
  if (nlqRes.columns.includes('calendar_date') && nlqRes.columns.includes('day_label')) {
    lines.push(`Found **${rowCount} weekday non-instructional dates** in \`school_calendar\` [SQL]${ragCite}:`);
    lines.push('');
    for (const r of rows.slice(0, 12)) {
      lines.push(`- **${r.calendar_date}** (${r.weekday}): ${r.day_label}`);
    }
    return lines.join('\n');
  }
  if (nlqRes.columns.includes('month_label') && nlqRes.columns.includes('instructional_days')) {
    lines.push(`**Oakridge Fall 2025 Instructional Calendar Breakdown (${rowCount} months)** [SQL]${ragCite}:`);
    lines.push('');
    for (const r of rows) {
      lines.push(
        `- **${r.month_label}:** **${r.instructional_days}** instructional days · ${r.non_instructional_days} non-instructional days`,
      );
    }
    return lines.join('\n');
  }

  // 4. Student list results (Scenario 1, Scenario 3, failing, incomplete, flagged, tardies, GPA, dropped)
  if (nlqRes.columns.includes('student_number')) {
    const shown = rows.slice(0, 8);
    lines.push(
      `Found **${rowCount} matching student${rowCount === 1 ? '' : 's'}** for: *${interpretedQuestion}* [SQL]${ragCite}`,
    );
    lines.push('');

    for (const r of shown) {
      const stuNum = String(r.student_number);
      const stuName = String(r.student_name ?? stuNum);
      const grade = r.grade_level !== undefined ? formatGradeLevel(Number(r.grade_level)) : '';
      const metrics: string[] = [];

      if (r.score_diff !== undefined) {
        const avgCols = nlqRes.columns.filter((c) => c.endsWith('_avg'));
        if (avgCols.length >= 2) {
          const labelA = avgCols[0].replace(/_avg$/, '').replace(/_/g, ' ');
          const labelB = avgCols[1].replace(/_avg$/, '').replace(/_/g, ' ');
          const diffVal = Number(r.score_diff);
          const diffSign = diffVal >= 0 ? '+' : '';
          metrics.push(
            `${labelA} **${Number(r[avgCols[0]]).toFixed(1)}** vs ${labelB} **${Number(r[avgCols[1]]).toFixed(1)}** (Δ **${diffSign}${diffVal.toFixed(1)}**)`,
          );
        }
      }
      if (r.subject_avg_score !== undefined) {
        metrics.push(
          `${r.subject_name ?? 'subject'} avg **${Number(r.subject_avg_score).toFixed(1)}**`,
        );
      }
      if (r.sept_missed_days !== undefined) {
        metrics.push(
          `**${r.sept_missed_days} Sept missed days**${r.sept_unexcused_days !== undefined ? ` (${r.sept_unexcused_days} unexcused)` : ''}`,
        );
      }
      if (r.ytd_tardies !== undefined) {
        metrics.push(`**${r.ytd_tardies} YTD tardies** (${r.total_minutes_late ?? 0} mins late)`);
      }
      if (r.prior_year_gpa !== undefined && r.prior_year_gpa !== null) {
        metrics.push(`prior GPA **${Number(r.prior_year_gpa).toFixed(2)}**${r.incoming_band ? ` (${r.incoming_band})` : ''}`);
      }
      if (r.section_code !== undefined && r.end_date !== undefined) {
        metrics.push(`dropped **${r.section_code}** (${r.course_code}) on ${r.end_date}`);
      }
      if (r.attendance_rate_30d !== undefined) {
        metrics.push(`30d att: **${formatPct(Number(r.attendance_rate_30d))}**`);
      }
      if (r.declining_courses !== undefined) {
        metrics.push(`**${r.declining_courses} declining**${r.declining_course_details ? ` (${r.declining_course_details})` : ''}`);
      }
      if (r.failing_courses !== undefined) {
        metrics.push(`**${r.failing_courses} failing**`);
      }
      if (r.incomplete_courses !== undefined) {
        metrics.push(`**${r.incomplete_courses} incomplete** of ${r.active_courses ?? '?'} active`);
      }
      if (r.lowest_course_score !== undefined && r.lowest_course_score !== null) {
        metrics.push(`lowest score **${Number(r.lowest_course_score).toFixed(1)}**`);
      }
      if (r.mean_current_score !== undefined && r.mean_current_score !== null) {
        metrics.push(`mean **${Number(r.mean_current_score).toFixed(1)}**`);
      }
      if (r.current_mean_score !== undefined && r.current_mean_score !== null) {
        metrics.push(`current mean **${Number(r.current_mean_score).toFixed(1)}**`);
      }
      if (r.risk_score !== undefined && r.risk_score !== null) {
        metrics.push(`risk **${Number(r.risk_score).toFixed(3)}**`);
      }

      const detailStr = metrics.length > 0 ? ` — ${metrics.join(' · ')}` : '';
      lines.push(`- [${stuName}](/students/${stuNum}) (\`${stuNum}\`${grade ? `, ${grade}` : ''})${detailStr}`);
    }

    if (rowCount > shown.length) {
      lines.push('');
      lines.push(
        `*Showing top ${shown.length} of **${rowCount}** matching students — expand the inline data preview below to inspect all rows.*`,
      );
    }

    if (appliedDefinitions.length > 0) {
      lines.push('');
      lines.push(`**Applied rules:** ${appliedDefinitions.slice(0, 2).join(' ')}${ragCite}`);
    }

    return lines.join('\n');
  }

  // 5. Generic tabular SQL result
  lines.push(`Query returned **${rowCount} rows** for: *${interpretedQuestion}* [SQL]${ragCite}`);
  lines.push('');
  for (const r of rows.slice(0, 6)) {
    const summary = nlqRes.columns
      .slice(0, 5)
      .map((col) => `**${col}:** ${String(r[col] ?? '—')}`)
      .join(' · ');
    lines.push(`- ${summary}`);
  }
  return lines.join('\n');
}

async function handleConversationalFallback(params: {
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
  llmFailureNotice?: string;
}): Promise<OrchestratorResult> {
  const { message, pageContext, history, chunks, ragSources, callbacks, startMs, llmFailureNotice } =
    params;
  const actionLinks: AssistantActionLink[] = [
    { label: 'Early-Warning Analytics', href: '/early-warning', description: 'View Scenario 1 & ML at-risk students' },
    { label: 'Section Grade Equity', href: '/sections?courseCode=HS-ALG2', description: 'Compare Algebra II OLS residuals' },
    { label: 'Teacher Rosters', href: '/rosters', description: 'Inspect teacher section rosters and marking period grades' },
  ];
  callbacks?.onActionLinks?.(actionLinks);

  const lines: string[] = [];
  const looksLikeDataQuestion =
    /\b(list|show|which|who|find|count|average|mean|higher|lower|better|worse|more|less|compare|top|bottom|students?|grades?|scores?|courses?|teachers?|sections?|attendance)\b/i.test(
      message,
    );

  if (llmFailureNotice) {
    lines.push(`> **External LLM request failed:** ${llmFailureNotice}`);
    lines.push('>');
    lines.push(
      '> Check your `OPENAI_API_KEY`, API quota/billing, or `OPENAI_MODEL` in `.env.local` and restart the server (or paste a direct read-only `SELECT ...` query).',
    );
    lines.push('');
  } else if (!getConfiguredLlmProvider() && looksLikeDataQuestion) {
    lines.push(
      `> **Offline \`Local RAG\` mode is active:** No \`OPENAI_API_KEY\` is loaded in this Next.js server process, and this question didn't match an offline semantic SQL template.`,
    );
    lines.push('>');
    lines.push(
      '> *(GitHub Actions Secrets do not inject into local `npm run dev` on your machine — add `OPENAI_API_KEY=sk-...` to `.env.local`, restart the server until the footer pill shows **OpenAI**, or paste a direct read-only `SELECT ...` query.)*',
    );
    lines.push('');
  }

  if (chunks.length > 0 && chunks[0].rrfScore > 0) {
    lines.push(`Here is the closest verified context from Oakridge USD's knowledge base [S1]:`);
    lines.push('');
    lines.push(`**${chunks[0].title}**`);
    lines.push(chunks[0].content);
    lines.push('');
  } else {
    lines.push(`I'm the **Oakridge USD AI Analytics Assistant**, grounded in PostgreSQL 17, \`pgvector\` hybrid search, and read-only \`nlq_reader\` SQL.`);
    lines.push('');
  }

  lines.push('Try asking me:');
  lines.push('- *"Which 10th graders missed more than five days in September but are passing everything?"*');
  lines.push('- *"Which students have attendance below 85% over the last 30 days and declining grades in at least two courses?"*');
  lines.push('- *"Compare grade distributions across sections of Algebra II"*');
  lines.push('- *"Explain why STU-EDGE-001 is flagged and find their most similar peers"*');
  lines.push('- *"How does Oakridge define passing everything and a declining course?"*');

  let finalContent = lines.join('\n');
  let synthesisMode = 'hybrid-rag-only';

  if (getConfiguredLlmProvider() && !llmFailureNotice) {
    try {
      callbacks?.onStatus?.('Synthesizing answer...');
      const llm = await synthesizeNarrativeWithExternalLlm(
        'You are the Oakridge Unified School District K-12 counselor analytics assistant. Answer clearly and concisely using the retrieved district knowledge and recent chat context. Cite retrieved sources inline as [S1], [S2], etc., and explain what data queries you can run if needed. Never invent student numbers or statistics.',
        `Counselor Message: ${message}\n\nActive Page Context: ${JSON.stringify(pageContext ?? { pathname: '/' })}\n\nRetrieved Knowledge:\n${buildRagPromptContext(chunks)}`,
        history?.map((h) => ({ role: h.role, content: h.content })),
      );
      if (llm?.text) {
        finalContent = llm.text;
        synthesisMode = `rag-${llm.provider}`;
      }
    } catch (err) {
      console.warn('[rag/orchestrator] Conversational LLM fallback:', err);
    }
  }

  return {
    content: finalContent,
    parts: {
      ragSources,
      sqlExecution: null,
      actionLinks,
      pageContext,
    },
    metadata: {
      route: 'rag-guidance',
      executionMs: Date.now() - startMs,
      dbRole: 'nlq_reader',
      translatorMode: synthesisMode,
      ...(llmFailureNotice ? { llmError: llmFailureNotice } : {}),
    },
  };
}

async function handleDirectSqlRoute(params: {
  directSql: string;
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
}): Promise<OrchestratorResult> {
  const { directSql, message, pageContext, history, chunks, ragSources, callbacks, startMs } = params;
  callbacks?.onStatus?.('Validating & executing read-only SQL (nlq_reader)...');

  const nlqRes = await executeGuardedSql({
    question: message,
    rawSql: directSql,
    interpretedQuestion:
      'Execute custom read-only PostgreSQL SELECT/WITH query under restricted role nlq_reader.',
    appliedDefinitions: [
      'Direct read-only SQL validated by sql-guard and bounded to MAX_NLQ_ROWS = 200 under nlq_reader.',
    ],
    translatorMode: 'direct-sql',
    limit: MAX_NLQ_ROWS,
  });

  if (nlqRes.status === 'rejected') {
    const rejectionReason =
      nlqRes.errorMessage ?? 'Query blocked by Oakridge USD read-only SQL guardrails.';
    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);
    return {
      content:
        `**Query blocked by read-only SQL safety guardrails.**\n\n` +
        `${rejectionReason}\n\n` +
        `Only single read-only \`SELECT\` or \`WITH\` queries referencing approved academic/analytics tables and views under \`nlq_reader\` are permitted.`,
      parts: {
        ragSources,
        sqlExecution: null,
        actionLinks,
        pageContext,
        rejected: true,
        rejectionReason,
      },
      metadata: {
        route: 'rejected',
        executionMs: Date.now() - startMs,
        dbRole: 'nlq_reader',
        translatorMode: 'direct-sql',
      },
    };
  }

  if (nlqRes.status === 'error') {
    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);
    const failedExec: AssistantSqlExecution = {
      interpretedQuestion: nlqRes.interpretedQuestion,
      appliedDefinitions: nlqRes.appliedDefinitions,
      sql: nlqRes.sql ?? directSql,
      rowCount: 0,
      executionMs: nlqRes.executionMs,
      dbRole: 'nlq_reader',
      translatorMode: 'direct-sql',
      columns: [],
      previewRows: [],
    };
    callbacks?.onSqlResult?.(failedExec);
    callbacks?.onSqlExecutions?.([failedExec]);

    return {
      content: `The read-only PostgreSQL query returned an error under \`nlq_reader\`: \`${nlqRes.errorMessage ?? 'Unknown database error'}\`. Expand **Executed SQL** below to inspect the query.`,
      parts: {
        ragSources,
        sqlExecution: failedExec,
        sqlExecutions: [failedExec],
        actionLinks,
        pageContext,
      },
      metadata: {
        route: 'sql-error',
        executionMs: Date.now() - startMs,
        dbRole: 'nlq_reader',
        translatorMode: 'direct-sql',
      },
    };
  }

  const sqlExecution: AssistantSqlExecution = {
    interpretedQuestion: nlqRes.interpretedQuestion,
    appliedDefinitions: nlqRes.appliedDefinitions,
    sql: nlqRes.sql ?? directSql,
    rowCount: nlqRes.rowCount,
    executionMs: nlqRes.executionMs,
    dbRole: 'nlq_reader',
    translatorMode: 'direct-sql',
    columns: nlqRes.columns,
    previewRows: nlqRes.rows.slice(0, PREVIEW_ROW_LIMIT),
  };
  callbacks?.onSqlResult?.(sqlExecution);
  callbacks?.onSqlExecutions?.([sqlExecution]);

  const actionLinks = buildActionLinksFromColumnsAndRows(nlqRes.columns, nlqRes.rows);
  callbacks?.onActionLinks?.(actionLinks);

  callbacks?.onStatus?.('Synthesizing answer...');
  let finalContent = buildAnalyticalMarkdown(nlqRes, chunks);
  let synthesisMode = 'direct-sql-deterministic';

  if (getConfiguredLlmProvider()) {
    try {
      const llm = await synthesizeNarrativeWithExternalLlm(
        'You are an Oakridge USD K-12 analytics assistant. Summarize the exact result returned by the user-provided read-only SQL query concisely in Markdown. Cite [SQL], never fabricate values, and link any student rows using [Student Name](/students/<student_number>).',
        `Executed SQL:\n${sqlExecution.sql}\n\nTotal Rows Returned: ${nlqRes.rowCount}\nTop Rows JSON:\n${JSON.stringify(nlqRes.rows.slice(0, 20))}`,
        history?.map((h) => ({ role: h.role, content: h.content })),
      );
      if (llm?.text) {
        finalContent = llm.text;
        synthesisMode = `direct-sql-${llm.provider}`;
      }
    } catch (err) {
      console.warn('[rag/orchestrator] Direct SQL LLM synthesis fallback:', err);
    }
  }

  return {
    content: finalContent,
    parts: {
      ragSources,
      sqlExecution,
      sqlExecutions: [sqlExecution],
      actionLinks,
      pageContext,
    },
    metadata: {
      route: 'direct-sql',
      rowCount: nlqRes.rowCount,
      executionMs: Date.now() - startMs,
      dbRole: 'nlq_reader',
      translatorMode: 'direct-sql',
      synthesisMode,
    },
  };
}

async function handleAgenticLlmRoute(params: {
  message: string;
  resolvedStudentNumber: string | null;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  chunks: RetrievedKnowledgeChunk[];
  ragSources: RagSourceItem[];
  callbacks?: OrchestratorCallbacks;
  startMs: number;
}): Promise<OrchestratorResult | null> {
  const {
    message,
    resolvedStudentNumber,
    pageContext,
    history,
    chunks,
    ragSources,
    callbacks,
    startMs,
  } = params;
  const llmProvider = getConfiguredLlmProvider();
  if (!llmProvider) return null;

  callbacks?.onStatus?.(
    `Planning custom read-only SQL (${llmProvider === 'openai' ? 'OpenAI' : 'Gemini'})...`,
  );

  const executedSqlList: AssistantSqlExecution[] = [];
  const rawOutputs: AgenticSqlToolOutput[] = [];

  const promptMessage =
    resolvedStudentNumber && !message.toUpperCase().includes(resolvedStudentNumber)
      ? `${message}\n[Context Note: Deictic student reference resolves to ${resolvedStudentNumber}.]`
      : message;

  const agenticResult = await runAgenticSqlAssistantWithExternalLlm({
    message: promptMessage,
    pageContext,
    ragContext: buildRagPromptContext(chunks),
    history,
    onStatus: callbacks?.onStatus,
    maxToolCalls: 3,
    executeSqlTool: async (toolInput: AgenticSqlToolInput): Promise<AgenticSqlToolOutput> => {
      const nlqRes = await executeGuardedSql({
        question: message,
        rawSql: toolInput.sql,
        interpretedQuestion: toolInput.interpretedQuestion,
        appliedDefinitions: toolInput.appliedDefinitions,
        translatorMode: llmProvider,
        limit: toolInput.limit ?? MAX_NLQ_ROWS,
      });

      const sqlExec: AssistantSqlExecution = {
        interpretedQuestion: nlqRes.interpretedQuestion,
        appliedDefinitions: nlqRes.appliedDefinitions,
        sql: nlqRes.sql ?? toolInput.sql,
        rowCount: nlqRes.rowCount,
        executionMs: nlqRes.executionMs,
        dbRole: 'nlq_reader',
        translatorMode: llmProvider,
        columns: nlqRes.columns,
        previewRows: nlqRes.rows.slice(0, PREVIEW_ROW_LIMIT),
      };

      if (nlqRes.status !== 'rejected') {
        executedSqlList.push(sqlExec);
        callbacks?.onSqlResult?.(sqlExec);
        callbacks?.onSqlExecutions?.([...executedSqlList]);
      }

      const out: AgenticSqlToolOutput = {
        status: nlqRes.status,
        sql: nlqRes.sql ?? toolInput.sql,
        interpretedQuestion: nlqRes.interpretedQuestion,
        appliedDefinitions: nlqRes.appliedDefinitions,
        rowCount: nlqRes.rowCount,
        truncated: nlqRes.truncated,
        executionMs: nlqRes.executionMs,
        columns: nlqRes.columns,
        rows: nlqRes.rows,
        errorMessage: nlqRes.errorMessage,
      };
      rawOutputs.push(out);
      return out;
    },
  });

  if (!agenticResult) return null;

  const succeededOutputs = rawOutputs.filter((q) => q.status === 'success');
  const rejectedOutputs = rawOutputs.filter((q) => q.status === 'rejected');
  const allRejected =
    rawOutputs.length > 0 &&
    succeededOutputs.length === 0 &&
    rejectedOutputs.length === rawOutputs.length;

  if (allRejected) {
    const rejectionReason =
      rejectedOutputs[rejectedOutputs.length - 1]?.errorMessage ??
      'Query blocked by Oakridge USD read-only SQL guardrails.';
    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);
    return {
      content:
        `**Request blocked by read-only SQL guardrails.**\n\n` +
        `${rejectionReason}`,
      parts: {
        ragSources,
        sqlExecution: null,
        actionLinks,
        pageContext,
        rejected: true,
        rejectionReason,
      },
      metadata: {
        route: 'rejected',
        executionMs: Date.now() - startMs,
        dbRole: 'nlq_reader',
        translatorMode: `${agenticResult.provider}-agentic`,
      },
    };
  }

  let primarySql: AssistantSqlExecution | null = null;
  let lastSuccessOut: AgenticSqlToolOutput | null = null;
  for (let i = rawOutputs.length - 1; i >= 0; i--) {
    if (rawOutputs[i].status === 'success') {
      lastSuccessOut = rawOutputs[i];
      break;
    }
  }
  if (lastSuccessOut) {
    primarySql = {
      interpretedQuestion: lastSuccessOut.interpretedQuestion,
      appliedDefinitions: lastSuccessOut.appliedDefinitions,
      sql: lastSuccessOut.sql,
      rowCount: lastSuccessOut.rowCount,
      executionMs: lastSuccessOut.executionMs,
      dbRole: 'nlq_reader',
      translatorMode: agenticResult.provider,
      columns: lastSuccessOut.columns,
      previewRows: lastSuccessOut.rows.slice(0, PREVIEW_ROW_LIMIT),
    };
  } else if (executedSqlList.length > 0) {
    primarySql = executedSqlList[executedSqlList.length - 1];
  }

  if (primarySql) {
    callbacks?.onSqlResult?.(primarySql);
    callbacks?.onSqlExecutions?.(executedSqlList);
  }

  const actionLinks = lastSuccessOut
    ? buildActionLinksFromColumnsAndRows(lastSuccessOut.columns, lastSuccessOut.rows)
    : [];
  callbacks?.onActionLinks?.(actionLinks);

  return {
    content: agenticResult.text,
    parts: {
      ragSources,
      sqlExecution: primarySql,
      ...(executedSqlList.length > 0 ? { sqlExecutions: executedSqlList } : {}),
      actionLinks,
      pageContext,
    },
    metadata: {
      route: executedSqlList.length > 0 ? 'rag-sql-agentic' : 'rag-agentic',
      queryCount: executedSqlList.length,
      rowCount: primarySql?.rowCount ?? 0,
      executionMs: Date.now() - startMs,
      dbRole: 'nlq_reader',
      translatorMode: `${agenticResult.provider}-agentic`,
      model: agenticResult.model,
    },
  };
}

export async function runAssistantTurn(params: {
  message: string;
  pageContext?: AssistantPageContext;
  history?: AssistantHistoryTurn[];
  callbacks?: OrchestratorCallbacks;
}): Promise<OrchestratorResult> {
  const startMs = Date.now();
  const message = params.message.trim();
  const { pageContext, history, callbacks } = params;

  // 1. Strict safety guard BEFORE any SQL or entity queries
  const safety = checkSafety(message);
  if (!safety.safe) {
    callbacks?.onStatus?.('Blocked unsafe request...');
    const rejectionReason =
      safety.reason ??
      'Refused: the assistant only executes safe read-only queries under nlq_reader.';

    await recordAssistantSqlAudit({
      question: message,
      sql: null,
      translatorMode: 'rag-safety-guard',
      executionMs: Date.now() - startMs,
      rowCount: 0,
      status: 'rejected',
      errorMessage: rejectionReason,
    });

    const actionLinks: AssistantActionLink[] = [];
    callbacks?.onActionLinks?.(actionLinks);

    return {
      content:
        `**Request blocked by read-only safety guardrails.**\n\n` +
        `${rejectionReason}\n\n` +
        `Oakridge USD enforces defense-in-depth at both the application SQL guard and PostgreSQL \`nlq_reader\` role (\`default_transaction_read_only = on\`, \`statement_timeout = 5000ms\`, and \`REVOKE ALL\` on \`nl_query_logs\` and \`assistant_*\` tables). ` +
        `You can ask read-only questions about attendance, grades, section equity, student profiles, or district policies instead.`,
      parts: {
        ragSources: [],
        sqlExecution: null,
        actionLinks,
        pageContext,
        rejected: true,
        rejectionReason,
      },
      metadata: {
        route: 'rejected',
        executionMs: Date.now() - startMs,
        dbRole: 'nlq_reader',
        translatorMode: 'rag-safety-guard',
      },
    };
  }

  // 2. Always execute Hybrid RRF RAG retrieval via nlq_reader
  callbacks?.onStatus?.('Retrieving pgvector knowledge...');
  const chunks = await retrieveKnowledgeFull(message, pageContext, 4);
  const ragSources = stripChunksToSources(chunks);
  callbacks?.onRagSources?.(ragSources);

  // 3A. Direct User-Supplied Read-Only SQL Route
  const directSql = extractDirectReadOnlySql(message);
  if (directSql) {
    return handleDirectSqlRoute({
      directSql,
      message,
      pageContext,
      history,
      chunks,
      ragSources,
      callbacks,
      startMs,
    });
  }

  // 3B. Student-Specific / Page-Context / Similar Peers Route
  const targetStudentNumber = await resolveTargetStudentNumber(message, pageContext, history);
  if (targetStudentNumber && !isCustomStudentDataQuery(message)) {
    return handleStudentRoute({
      studentIdentifier: targetStudentNumber,
      message,
      pageContext,
      history,
      chunks,
      ragSources,
      callbacks,
      startMs,
    });
  }

  // 3C. Pure Policy / Operational Definition / Schema Explanation Route
  const asksForLiveData =
    /\b(how\s+many|count|list|show|top|highest|lowest|average|mean|roc[\s-]*auc|pr[\s-]*auc|rank|factors?\s+by|which\s+students|who\s+|tardies|minutes\s+late|dropped|open\s+seats|pass\s*rate|gpa)\b/i.test(
      message,
    );
  if (!COHORT_ANALYTICAL_PATTERN.test(message) && POLICY_DEFINITION_PATTERN.test(message) && !asksForLiveData) {
    return handlePolicyRoute({
      message,
      pageContext,
      history,
      chunks,
      ragSources,
      callbacks,
      startMs,
    });
  }

  // 3D. Agentic Custom SQL Assistant (OpenAI / Gemini tool-calling loop with full 16-table + 5-view schema)
  let llmFailureNotice: string | undefined;
  if (getConfiguredLlmProvider() && !isCanonicalAcceptanceScenario(message)) {
    try {
      const agentic = await handleAgenticLlmRoute({
        message,
        resolvedStudentNumber: targetStudentNumber,
        pageContext,
        history,
        chunks,
        ragSources,
        callbacks,
        startMs,
      });
      if (agentic) {
        return agentic;
      }
    } catch (err) {
      llmFailureNotice = err instanceof Error ? err.message : String(err);
      console.warn('[rag/orchestrator] Agentic LLM route failed, falling back cleanly:', err);
    }
  }

  // 3E. Deterministic Analytical / Expanded Local Semantic Fallback Route
  return handleAnalyticalRoute({
    message,
    pageContext,
    history,
    chunks,
    ragSources,
    callbacks,
    startMs,
    llmFailureNotice,
  });
}
