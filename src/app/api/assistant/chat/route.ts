import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminPool } from '@/db';
import { generateChatTitleWithExternalLlm } from '@/lib/nlq/llm-translator';
import { AssistantHistoryTurn, runAssistantTurn } from '@/lib/rag/orchestrator';
import {
  AssistantMessageDto,
  AssistantMessageParts,
  AssistantPageContext,
} from '@/lib/rag/types';

export const dynamic = 'force-dynamic';

const DEFAULT_USER_ID = 'USR-COUN-004';

const PageContextSchema = z.object({
  pathname: z.string().min(1).max(200),
  studentNumber: z.string().max(64).optional(),
  courseCode: z.string().max(64).optional(),
  schoolId: z.string().max(64).optional(),
});

const ChatTurnSchema = z.object({
  chatId: z.string().trim().min(1).max(64).optional(),
  message: z.string().trim().min(1).max(1000),
  pageContext: PageContextSchema.optional(),
  stream: z.boolean().optional(),
});

function buildAutoTitle(message: string): string {
  const cleaned = message
    .replace(/\s+/g, ' ')
    .replace(/^[?.,!\s]+|[?.,!\s]+$/g, '')
    .trim();
  if (!cleaned) return 'Counselor inquiry';
  if (cleaned.length <= 60) return cleaned;
  const sliced = cleaned.slice(0, 58);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > 32 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut}…`;
}

async function resolveSmartTitle(message: string): Promise<string> {
  const llmTitle = await generateChatTitleWithExternalLlm(message);
  return llmTitle || buildAutoTitle(message);
}

function chunkTextForStreaming(text: string, chunkSize = 56): string[] {
  if (!text) return [];
  const chunks: string[] = [];
  let idx = 0;
  while (idx < text.length) {
    let end = Math.min(text.length, idx + chunkSize);
    if (end < text.length) {
      const nextSpace = text.indexOf(' ', end);
      if (nextSpace !== -1 && nextSpace - end <= 16) {
        end = nextSpace + 1;
      }
    }
    chunks.push(text.slice(idx, end));
    idx = end;
  }
  return chunks;
}

async function ensureChatAndPersistUserTurn(params: {
  requestedChatId?: string;
  message: string;
  pageContext: AssistantPageContext;
}): Promise<{
  chatId: string;
  chatTitle: string;
  userMessage: AssistantMessageDto;
  history: AssistantHistoryTurn[];
}> {
  const { requestedChatId, message, pageContext } = params;
  let chatId = '';
  let chatTitle = 'New conversation';

  if (requestedChatId) {
    const existing = await adminPool.query<{ chat_id: string; title: string }>(
      `
      SELECT chat_id, title
      FROM assistant_chats
      WHERE chat_id = $1 AND deleted_at IS NULL
      LIMIT 1
      `,
      [requestedChatId],
    );
    if (existing.rows.length > 0) {
      chatId = existing.rows[0].chat_id;
      chatTitle = existing.rows[0].title;
    }
  }

  if (!chatId) {
    chatId = `CHAT-${crypto.randomUUID().slice(0, 12)}`;
    chatTitle = await resolveSmartTitle(message);
    await adminPool.query(
      `
      INSERT INTO assistant_chats (chat_id, title, user_id, page_context)
      VALUES ($1, $2, $3, $4::jsonb)
      `,
      [chatId, chatTitle, DEFAULT_USER_ID, JSON.stringify(pageContext)],
    );
  } else if (chatTitle === 'New conversation') {
    chatTitle = await resolveSmartTitle(message);
    await adminPool.query(
      `
      UPDATE assistant_chats
      SET title = $1, page_context = $2::jsonb, updated_at = NOW()
      WHERE chat_id = $3
      `,
      [chatTitle, JSON.stringify(pageContext), chatId],
    );
  } else {
    await adminPool.query(
      `
      UPDATE assistant_chats
      SET page_context = $1::jsonb, updated_at = NOW()
      WHERE chat_id = $2
      `,
      [JSON.stringify(pageContext), chatId],
    );
  }

  // Load recent history before inserting current user message
  const histRes = await adminPool.query<{
    role: 'user' | 'assistant';
    content: string;
    parts: AssistantMessageParts | null;
  }>(
    `
    SELECT role, content, parts
    FROM (
      SELECT role, content, parts, created_at, message_id
      FROM assistant_messages
      WHERE chat_id = $1
      ORDER BY created_at DESC, message_id DESC
      LIMIT 8
    ) recent
    ORDER BY created_at ASC, message_id ASC
    `,
    [chatId],
  );

  const history: AssistantHistoryTurn[] = histRes.rows.map((r) => ({
    role: r.role,
    content: r.content,
    parts: r.parts ?? {},
  }));

  const userMessageId = `MSG-${crypto.randomUUID().slice(0, 12)}`;
  const userParts: AssistantMessageParts = { pageContext };
  const userInsert = await adminPool.query<{ created_at: Date }>(
    `
    INSERT INTO assistant_messages (message_id, chat_id, role, content, parts, metadata)
    VALUES ($1, $2, 'user', $3, $4::jsonb, '{}'::jsonb)
    RETURNING created_at
    `,
    [userMessageId, chatId, message, JSON.stringify(userParts)],
  );

  const userMessage: AssistantMessageDto = {
    messageId: userMessageId,
    chatId,
    role: 'user',
    content: message,
    parts: userParts,
    metadata: {},
    createdAt: new Date(userInsert.rows[0].created_at).toISOString(),
    feedback: null,
  };

  return { chatId, chatTitle, userMessage, history };
}

async function persistAssistantMessage(params: {
  chatId: string;
  content: string;
  parts: AssistantMessageParts;
  metadata: Record<string, unknown>;
}): Promise<AssistantMessageDto> {
  const messageId = `MSG-${crypto.randomUUID().slice(0, 12)}`;
  const res = await adminPool.query<{ created_at: Date }>(
    `
    INSERT INTO assistant_messages (message_id, chat_id, role, content, parts, metadata)
    VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5::jsonb)
    RETURNING created_at
    `,
    [
      messageId,
      params.chatId,
      params.content,
      JSON.stringify(params.parts),
      JSON.stringify(params.metadata),
    ],
  );

  await adminPool.query(
    `UPDATE assistant_chats SET updated_at = NOW() WHERE chat_id = $1`,
    [params.chatId],
  );

  return {
    messageId,
    chatId: params.chatId,
    role: 'assistant',
    content: params.content,
    parts: params.parts,
    metadata: params.metadata,
    createdAt: new Date(res.rows[0].created_at).toISOString(),
    feedback: null,
  };
}

export async function POST(req: NextRequest) {
  try {
    const json = await req.json().catch(() => null);
    const parsed = ChatTurnSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid chat message payload.', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { chatId: requestedChatId, message, stream: streamPref } = parsed.data;
    const pageContext: AssistantPageContext = parsed.data.pageContext ?? { pathname: '/' };

    const accept = req.headers.get('accept') ?? '';
    const wantsJson =
      streamPref === false ||
      (streamPref !== true &&
        accept.includes('application/json') &&
        !accept.includes('text/event-stream'));

    const { chatId, chatTitle, userMessage, history } = await ensureChatAndPersistUserTurn({
      requestedChatId,
      message,
      pageContext,
    });

    if (wantsJson) {
      const result = await runAssistantTurn({
        message,
        pageContext,
        history,
      });

      const assistantMessage = await persistAssistantMessage({
        chatId,
        content: result.content,
        parts: result.parts,
        metadata: result.metadata,
      });

      return NextResponse.json({
        chatId,
        chatTitle,
        userMessage,
        assistantMessage,
      });
    }

    // Server-Sent Events (text/event-stream) response
    const encoder = new TextEncoder();
    const sseStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sendEvent = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        try {
          sendEvent({
            type: 'chat',
            chatId,
            chatTitle,
            title: chatTitle,
            userMessage,
          });

          const result = await runAssistantTurn({
            message,
            pageContext,
            history,
            callbacks: {
              onStatus: (stage) => {
                sendEvent({ type: 'status', stage, label: stage, message: stage });
              },
              onRagSources: (sources) => {
                sendEvent({ type: 'rag_sources', ragSources: sources, sources });
              },
              onSqlResult: (sqlExecution) => {
                sendEvent({ type: 'sql_result', sqlExecution });
              },
              onSqlExecutions: (sqlExecutions) => {
                sendEvent({ type: 'sql_executions', sqlExecutions });
              },
              onSimilarStudents: (similarStudents) => {
                sendEvent({ type: 'similar_students', similarStudents });
              },
              onActionLinks: (actionLinks) => {
                sendEvent({ type: 'action_links', actionLinks });
              },
            },
          });

          for (const delta of chunkTextForStreaming(result.content)) {
            sendEvent({ type: 'text_delta', delta, text: delta });
          }

          const assistantMessage = await persistAssistantMessage({
            chatId,
            content: result.content,
            parts: result.parts,
            metadata: result.metadata,
          });

          sendEvent({
            type: 'done',
            chatId,
            chatTitle,
            userMessage,
            message: assistantMessage,
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Unexpected assistant error.';
          sendEvent({ type: 'error', error: errMsg, message: errMsg });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(sseStream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unexpected server error.' },
      { status: 500 },
    );
  }
}
