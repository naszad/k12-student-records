import fs from 'node:fs';
import path from 'node:path';

export interface RagEmbeddingModel {
  dim: number;
  token_pattern: string;
  stopWords: Set<string>;
  vocabulary: Record<string, number>;
  idf: number[];
  components: number[][];
}

let cachedModel: RagEmbeddingModel | null = null;
let cachedMtimeMs: number | null = null;
let warnedMissing = false;

function getModelPath(): string {
  return path.resolve(process.cwd(), 'python', 'output', 'rag_embedding_model.json');
}

export function clearEmbeddingModelCache(): void {
  cachedModel = null;
  cachedMtimeMs = null;
  warnedMissing = false;
}

export function loadEmbeddingModel(): RagEmbeddingModel | null {
  const modelPath = getModelPath();
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(modelPath).mtimeMs;
  } catch {
    cachedModel = null;
    cachedMtimeMs = null;
    if (!warnedMissing) {
      console.warn(
        `[rag/embedder] Embedding model not found at ${modelPath}; falling back to lexical full-text retrieval.`,
      );
      warnedMissing = true;
    }
    return null;
  }

  if (cachedModel && cachedMtimeMs === mtimeMs) {
    return cachedModel;
  }

  try {
    const raw = fs.readFileSync(modelPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<RagEmbeddingModel> & { stop_words?: string[] };
    if (
      parsed.dim !== 64 ||
      !parsed.vocabulary ||
      !Array.isArray(parsed.idf) ||
      !Array.isArray(parsed.components) ||
      parsed.components.length !== parsed.dim ||
      !parsed.components.every((row) => Array.isArray(row) && row.length === parsed.idf?.length)
    ) {
      console.warn('[rag/embedder] Invalid rag_embedding_model.json structure; falling back to lexical search.');
      return null;
    }

    cachedModel = {
      dim: parsed.dim,
      token_pattern: parsed.token_pattern ?? '[a-z0-9]{2,}',
      stopWords: new Set(parsed.stop_words ?? []),
      vocabulary: parsed.vocabulary,
      idf: parsed.idf,
      components: parsed.components,
    };
    cachedMtimeMs = mtimeMs;
    warnedMissing = false;
    return cachedModel;
  } catch (err) {
    console.warn(
      '[rag/embedder] Failed to read rag_embedding_model.json; falling back to lexical search:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * Deterministic local TF-IDF + TruncatedSVD query projector matching
 * `python/build_rag_index.py` (64-D L2-normalized vector).
 */
export function embedQueryText(text: string): number[] | null {
  const model = loadEmbeddingModel();
  if (!model) return null;

  // scikit-learn removes stop words before constructing adjacent bigrams.
  const tokens = text.toLowerCase().match(/[a-z0-9]{2,}/g)?.filter((word) => !model.stopWords.has(word));
  if (!tokens || tokens.length === 0) return null;

  const vocab = model.vocabulary;
  const counts = new Map<number, number>();

  for (let i = 0; i < tokens.length; i++) {
    const uni = tokens[i];
    if (Object.hasOwn(vocab, uni)) {
      const idx = vocab[uni];
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
    if (i + 1 < tokens.length) {
      const bi = `${uni} ${tokens[i + 1]}`;
      if (Object.hasOwn(vocab, bi)) {
        const idx = vocab[bi];
        counts.set(idx, (counts.get(idx) ?? 0) + 1);
      }
    }
  }

  if (counts.size === 0) return null;

  const sparse: Array<[number, number]> = [];
  let tfidfNormSq = 0;
  for (const [idx, tf] of counts.entries()) {
    const idf = model.idf[idx] ?? 0;
    const val = (1 + Math.log(tf)) * idf;
    sparse.push([idx, val]);
    tfidfNormSq += val * val;
  }

  const tfidfNorm = Math.sqrt(tfidfNormSq);
  if (tfidfNorm < 1e-12) return null;

  for (let i = 0; i < sparse.length; i++) {
    sparse[i][1] /= tfidfNorm;
  }

  const dim = model.dim;
  const out = new Array<number>(dim).fill(0);
  let outNormSq = 0;

  for (let d = 0; d < dim; d++) {
    const row = model.components[d];
    if (!row) continue;
    let acc = 0;
    for (let i = 0; i < sparse.length; i++) {
      const [idx, val] = sparse[i];
      acc += (row[idx] ?? 0) * val;
    }
    out[d] = acc;
    outNormSq += acc * acc;
  }

  const outNorm = Math.sqrt(outNormSq);
  if (outNorm < 1e-12) return null;

  for (let d = 0; d < dim; d++) {
    out[d] /= outNorm;
  }

  return out;
}

export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.map((v) => v.toFixed(6)).join(',')}]`;
}

export function embedQueryToPgVector(text: string): string | null {
  const vec = embedQueryText(text);
  if (!vec) return null;
  return toPgVectorLiteral(vec);
}
