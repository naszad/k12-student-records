const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /--|\/\*|\*\//, reason: 'SQL comments are disallowed in NLQ queries.' },
  { pattern: /;/, reason: 'Multiple statements or semicolons are disallowed.' },
  {
    pattern:
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|MERGE|UPSERT|COPY|CALL|DO|EXECUTE|PREPARE|DEALLOCATE|SET|RESET|SHOW|LOCK|VACUUM|ANALYZE|CLUSTER|COMMENT|SECURITY|INTO)\b/i,
    reason: 'Write, DDL, session-mutating, or procedural SQL keywords are forbidden.',
  },
  {
    pattern:
      /\b(pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|dblink|lo_import|lo_export|lo_unlink|query_to_xml)\b/i,
    reason: 'Administrative or side-effecting PostgreSQL system functions are forbidden.',
  },
  {
    pattern:
      /\b(information_schema|pg_catalog|pg_roles|pg_shadow|pg_authid|nl_query_logs|assistant_chats|assistant_messages|assistant_message_feedback)\b/i,
    reason: 'Access to system catalogs, audit logs, and assistant conversation tables is restricted.',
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

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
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
