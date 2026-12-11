const RAW_FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /--|\/\*|\*\//, reason: 'SQL comments are disallowed in NLQ queries.' },
  { pattern: /;/, reason: 'Multiple statements or semicolons are disallowed.' },
  {
    pattern: /\$[a-zA-Z0-9_]*\$/,
    reason: 'Dollar-quoted blocks are disallowed in read-only NLQ queries.',
  },
  {
    pattern:
      /\b(pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|dblink|lo_import|lo_export|lo_unlink|query_to_xml|pg_advisory_lock|pg_advisory_xact_lock|set_config|current_setting)\b/i,
    reason: 'Administrative or side-effecting PostgreSQL system functions are forbidden.',
  },
  {
    pattern:
      /\b(information_schema|pg_catalog|pg_roles|pg_shadow|pg_authid|pg_user|pg_stat_activity|nl_query_logs|assistant_chats|assistant_messages|assistant_message_feedback)\b/i,
    reason:
      'Access to system catalogs, audit logs, and assistant conversation tables is restricted.',
  },
];

const KEYWORD_FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|MERGE|UPSERT|COPY|CALL|DO|EXECUTE|PREPARE|DEALLOCATE|SET|RESET|SHOW|LOCK|VACUUM|ANALYZE|CLUSTER|COMMENT|SECURITY|INTO)\b/i,
    reason: 'Write, DDL, session-mutating, or procedural SQL keywords are forbidden.',
  },
  {
    pattern: /\bREPLACE\b(?!\s*\()/i,
    reason: 'DDL REPLACE statements are forbidden (only scalar REPLACE(...) is permitted).',
  },
  {
    pattern: /\bFOR\s+(?:NO\s+KEY\s+|KEY\s+)?(?:UPDATE|SHARE)\b/i,
    reason: 'Row-locking FOR UPDATE / FOR SHARE clauses are forbidden in read-only queries.',
  },
];

export const MAX_NLQ_ROWS = 200;

export interface GuardResult {
  ok: boolean;
  cleanSql?: string;
  boundedSql?: string;
  limitApplied: number;
  reason?: string;
}

/**
 * Replaces single-quoted string literals with empty quotes so legitimate text filters
 * such as 'call parent' or 'set theory' do not trigger keyword false positives.
 */
export function stripSingleQuotedStrings(sql: string): string {
  return sql.replace(/'(?:''|[^'])*'/g, "''");
}

export function validateAndBoundSql(
  rawSql: string,
  requestedLimit = MAX_NLQ_ROWS,
): GuardResult {
  const trimmed = rawSql.trim().replace(/;\s*$/, '');
  const limitApplied = Math.min(
    MAX_NLQ_ROWS,
    Math.max(1, Math.floor(requestedLimit || MAX_NLQ_ROWS)),
  );

  if (!trimmed) {
    return { ok: false, limitApplied, reason: 'Empty SQL statement.' };
  }

  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    return {
      ok: false,
      limitApplied,
      reason: 'Only read-only SELECT or WITH queries are permitted.',
    };
  }

  for (const rule of RAW_FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { ok: false, limitApplied, reason: rule.reason };
    }
  }

  const stripped = stripSingleQuotedStrings(trimmed);
  for (const rule of KEYWORD_FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(stripped)) {
      return { ok: false, limitApplied, reason: rule.reason };
    }
  }

  const boundedSql = `SELECT *\nFROM (\n${trimmed}\n) AS _nlq_bounded\nLIMIT ${limitApplied}`;

  return {
    ok: true,
    cleanSql: trimmed,
    boundedSql,
    limitApplied,
  };
}

/**
 * Extracts explicit read-only SQL when a user writes a SELECT or WITH query directly,
 * prefixes it with "sql:" / "run sql:", or wraps it in a fenced ```sql code block.
 * Carefully ignores natural-language sentences starting with English "Select ...".
 */
export function extractDirectReadOnlySql(message: string): string | null {
  const trimmed = message.trim();
  if (!trimmed) return null;

  // 1. Fenced SQL block (```sql ... ```)
  const fenced = trimmed.match(/^```(?:sql|postgresql|postgres)?\s*\r?\n([\s\S]+?)\r?\n```$/i);
  if (fenced?.[1]) {
    const body = fenced[1].trim();
    if (/^(SELECT|WITH)\b/i.test(body)) {
      return body;
    }
  }

  // 2. Explicit "sql:" or "run sql:" prefix
  const prefixed = trimmed.match(/^(?:run\s+)?sql\s*:\s*([\s\S]+)$/i);
  if (prefixed?.[1]) {
    const body = prefixed[1].trim();
    if (/^(SELECT|WITH)\b/i.test(body)) {
      return body;
    }
  }

  // 3. Raw CTE statement (WITH cte AS (...))
  if (/^WITH\s+[a-z_][a-z0-9_]*\s+AS\s*\(/i.test(trimmed)) {
    return trimmed;
  }

  // 4. Raw SELECT statement (must have FROM clause or SQL scalar function call, avoiding English "Select all 10th graders...")
  if (/^SELECT\s+/i.test(trimmed)) {
    const hasFrom = /\bFROM\b/i.test(trimmed);
    const hasSqlFunc =
      /^SELECT\s+(?:demo_as_of_date|score_to_letter|gpa_to_incoming_band|count|sum|avg|min|max|version|now|current_database)\s*\(/i.test(
        trimmed,
      );
    const looksLikeEnglishProse =
      !hasFrom &&
      !hasSqlFunc &&
      /^SELECT\s+(?:all|the|any|each|every|students?|10th|9th|11th|12th|8th|7th|which|who|my|our)\b/i.test(
        trimmed,
      );

    if (!looksLikeEnglishProse && (hasFrom || hasSqlFunc)) {
      return trimmed;
    }
  }

  return null;
}
