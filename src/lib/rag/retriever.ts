import { readonlyPool } from '@/db/readonly';
import { embedQueryToPgVector } from './embedder';
import type { AssistantPageContext, RagSourceItem } from './types';

export interface RetrievedKnowledgeChunk extends RagSourceItem {
  content: string;
  metadata: Record<string, unknown>;
}

const STOPWORDS = new Set([
  'a',
  'about',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'get',
  'give',
  'has',
  'have',
  'he',
  'her',
  'here',
  'him',
  'his',
  'how',
  'in',
  'into',
  'is',
  'it',
  'its',
  'me',
  'my',
  'of',
  'on',
  'or',
  'our',
  'out',
  'she',
  'should',
  'show',
  'so',
  'some',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'us',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

function buildSnippet(content: string, maxLen = 220): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  const sliced = normalized.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLen * 0.65) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[,;:-]+$/, '')}…`;
}

function buildOrTsQuery(text: string): string {
  const rawTokens = text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tok of rawTokens) {
    if (STOPWORDS.has(tok) || seen.has(tok)) continue;
    seen.add(tok);
    unique.push(tok);
    if (unique.length >= 16) break;
  }
  return unique.join(' | ');
}

function enrichQueryWithPageContext(
  query: string,
  pageContext?: AssistantPageContext,
): string {
  if (!pageContext) return query;
  const hints: string[] = [];
  const qLower = query.toLowerCase();

  if (
    pageContext.courseCode &&
    !qLower.includes(pageContext.courseCode.toLowerCase()) &&
    (/\b(this|current)\s+(course|class|section)\b/i.test(query) ||
      (pageContext.pathname.startsWith('/sections') &&
        /\b(section|equity|residual|grade|distribution)\b/i.test(query) &&
        !/\b(algebra|english|chemistry|geometry|history|biology|calculus|pre-?alg)\b/i.test(query)))
  ) {
    hints.push(pageContext.courseCode);
  }

  if (
    pageContext.studentNumber &&
    (/\b(this|current)\s+student\b/i.test(query) ||
      /\b(she|he|they|their|her|his)\b/i.test(query) ||
      /\b(flagged|similar|peer|peers|intervention|risk)\b/i.test(query))
  ) {
    hints.push('early warning risk factors behavior embedding mtss');
  }

  if (pageContext.schoolId && /\b(this|current|my)\s+school\b/i.test(query)) {
    hints.push(pageContext.schoolId);
  }

  return hints.length > 0 ? `${query} ${hints.join(' ')}` : query;
}

function round4(val: unknown): number {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
}

/**
 * Hybrid Reciprocal Rank Fusion (RRF) retriever executing strictly under
 * `nlq_reader` inside a READ ONLY transaction.
 * Combines pgvector HNSW cosine similarity (`<=>`) and PostgreSQL FTS (`ts_rank_cd`).
 */
export async function retrieveKnowledgeFull(
  query: string,
  pageContext?: AssistantPageContext,
  topK = 4,
): Promise<RetrievedKnowledgeChunk[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const limit = Math.max(1, Math.min(10, Math.floor(topK || 4)));
  const enrichedQuery = enrichQueryWithPageContext(cleanQuery, pageContext);
  const vecLiteral = embedQueryToPgVector(enrichedQuery);
  const orTsQuery = buildOrTsQuery(enrichedQuery);

  const client = await readonlyPool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");

    let rows: Array<{
      doc_id: string;
      doc_type: string;
      title: string;
      source_ref: string;
      content: string;
      metadata: Record<string, unknown> | null;
      vector_score: number;
      lexical_score: number;
      rrf_score: number;
    }> = [];

    if (vecLiteral) {
      const res = await client.query(
        `
        WITH vec_ranked AS (
          SELECT
            doc_id,
            GREATEST(0.0, 1.0 - (embedding <=> $1::vector))::float AS vector_score,
            ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector ASC, doc_id ASC) AS rank_vec
          FROM rag_documents
          ORDER BY embedding <=> $1::vector ASC, doc_id ASC
          LIMIT 25
        ),
        lex_raw AS (
          SELECT
            doc_id,
            CASE
              WHEN tsv @@ plainto_tsquery('english', $2) THEN
                (0.5 + 0.5 * ts_rank_cd(tsv, plainto_tsquery('english', $2), 32))::float
              WHEN $3 <> '' AND tsv @@ to_tsquery('english', $3) THEN
                (0.45 * ts_rank_cd(tsv, to_tsquery('english', $3), 32))::float
              ELSE 0.0
            END AS lexical_score
          FROM rag_documents
        ),
        lex_ranked AS (
          SELECT
            doc_id,
            lexical_score,
            ROW_NUMBER() OVER (ORDER BY lexical_score DESC, doc_id ASC) AS rank_lex
          FROM lex_raw
          WHERE lexical_score > 0
          ORDER BY lexical_score DESC, doc_id ASC
          LIMIT 25
        ),
        fused AS (
          SELECT
            COALESCE(v.doc_id, l.doc_id) AS doc_id,
            COALESCE(v.vector_score, 0.0)::float AS vector_score,
            COALESCE(l.lexical_score, 0.0)::float AS lexical_score,
            (
              COALESCE(1.0 / (60.0 + v.rank_vec), 0.0) +
              COALESCE(1.0 / (60.0 + l.rank_lex), 0.0)
            )::float AS rrf_score
          FROM vec_ranked v
          FULL OUTER JOIN lex_ranked l ON l.doc_id = v.doc_id
        )
        SELECT
          d.doc_id,
          d.doc_type,
          d.title,
          d.source_ref,
          d.content,
          d.metadata,
          f.vector_score,
          f.lexical_score,
          f.rrf_score
        FROM fused f
        JOIN rag_documents d ON d.doc_id = f.doc_id
        ORDER BY f.rrf_score DESC, f.vector_score DESC, f.lexical_score DESC, d.doc_id ASC
        LIMIT $4
        `,
        [vecLiteral, enrichedQuery, orTsQuery, limit],
      );
      rows = res.rows;
    } else {
      const res = await client.query(
        `
        WITH lex_raw AS (
          SELECT
            doc_id,
            CASE
              WHEN tsv @@ plainto_tsquery('english', $1) THEN
                (0.5 + 0.5 * ts_rank_cd(tsv, plainto_tsquery('english', $1), 32))::float
              WHEN $2 <> '' AND tsv @@ to_tsquery('english', $2) THEN
                (0.45 * ts_rank_cd(tsv, to_tsquery('english', $2), 32))::float
              ELSE 0.0
            END AS lexical_score
          FROM rag_documents
        ),
        lex_ranked AS (
          SELECT
            doc_id,
            lexical_score,
            ROW_NUMBER() OVER (ORDER BY lexical_score DESC, doc_id ASC) AS rank_lex
          FROM lex_raw
          ORDER BY lexical_score DESC, doc_id ASC
          LIMIT $3
        )
        SELECT
          d.doc_id,
          d.doc_type,
          d.title,
          d.source_ref,
          d.content,
          d.metadata,
          0.0::float AS vector_score,
          l.lexical_score,
          (CASE WHEN l.lexical_score > 0 THEN 1.0 / (60.0 + l.rank_lex) ELSE 0.0 END)::float AS rrf_score
        FROM lex_ranked l
        JOIN rag_documents d ON d.doc_id = l.doc_id
        ORDER BY l.lexical_score DESC, d.doc_id ASC
        LIMIT $3
        `,
        [enrichedQuery, orTsQuery, limit],
      );
      rows = res.rows;
    }

    await client.query('COMMIT');

    return rows.map((r) => ({
      docId: r.doc_id,
      docType: r.doc_type,
      title: r.title,
      sourceRef: r.source_ref,
      snippet: buildSnippet(r.content, 220),
      vectorScore: round4(r.vector_score),
      lexicalScore: round4(r.lexical_score),
      rrfScore: round4(r.rrf_score),
      content: r.content,
      metadata: r.metadata ?? {},
    }));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('[rag/retriever] Hybrid retrieval error:', err);
    return [];
  } finally {
    client.release();
  }
}

export async function retrieveKnowledge(
  query: string,
  pageContext?: AssistantPageContext,
  topK = 4,
): Promise<RagSourceItem[]> {
  const chunks = await retrieveKnowledgeFull(query, pageContext, topK);
  return chunks.map(({ content: _content, metadata: _metadata, ...item }) => item);
}
