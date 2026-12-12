import { apiFailure, counselorId, normalizePageContext, pageContextSchema, readJson } from '@/lib/api';
import crypto from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appPool } from '@/db';
import { getLlmRuntimeStatus } from '@/lib/nlq/llm-translator';
import type { AssistantChatSummary, AssistantPageContext } from '@/lib/rag/types';

export const dynamic = 'force-dynamic';

const CreateChatSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    pageContext: pageContextSchema.optional(),
  })
  .optional();

const RenameChatSchema = z.object({
  chatId: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(120),
});

const DeleteChatSchema = z.object({
  chatId: z.string().trim().min(1).max(64),
});

function mapChatSummary(row: {
  chat_id: string;
  title: string;
  page_context: unknown;
  created_at: Date | string;
  updated_at: Date | string;
  message_count?: number | string | null;
}): AssistantChatSummary {
  return {
    chatId: row.chat_id,
    title: row.title,
    pageContext: normalizePageContext(row.page_context),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    messageCount: Number(row.message_count ?? 0),
  };
}

export async function GET() {
  try {
    const res = await appPool.query<{
      chat_id: string;
      title: string;
      page_context: unknown;
      created_at: Date;
      updated_at: Date;
      message_count: number;
    }>(
      `
      SELECT
        c.chat_id,
        c.title,
        c.page_context,
        c.created_at,
        c.updated_at,
        COUNT(m.message_id)::int AS message_count
      FROM assistant_chats c
      LEFT JOIN assistant_messages m ON m.chat_id = c.chat_id
      WHERE c.user_id = $1 AND c.deleted_at IS NULL
      GROUP BY c.chat_id, c.title, c.page_context, c.created_at, c.updated_at
      ORDER BY c.updated_at DESC, c.created_at DESC
      LIMIT 30
      `,
      [counselorId],
    );

    const chats: AssistantChatSummary[] = res.rows.map(mapChatSummary);
    return NextResponse.json({ chats, llm: getLlmRuntimeStatus() });
  } catch (err) {
    return apiFailure(err, 'Failed to list assistant chats.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = CreateChatSchema.safeParse(await readJson(req));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid create chat payload.', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const chatId = `CHAT-${crypto.randomUUID()}`;
    const title = parsed.data?.title ?? 'New conversation';
    const pageContext: AssistantPageContext = parsed.data?.pageContext ?? { pathname: '/' };

    const res = await appPool.query<{
      chat_id: string;
      title: string;
      page_context: unknown;
      created_at: Date;
      updated_at: Date;
    }>(
      `
      INSERT INTO assistant_chats (chat_id, title, user_id, page_context)
      VALUES ($1, $2, $3, $4::jsonb)
      RETURNING chat_id, title, page_context, created_at, updated_at
      `,
      [chatId, title, counselorId, JSON.stringify(pageContext)],
    );

    const chat = mapChatSummary({ ...res.rows[0], message_count: 0 });
    return NextResponse.json({ chat, chatId: chat.chatId }, { status: 201 });
  } catch (err) {
    return apiFailure(err, 'Failed to create assistant chat.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const json = await readJson(req);
    const parsed = RenameChatSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid chat update payload.', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const res = await appPool.query<{
      chat_id: string;
      title: string;
      page_context: unknown;
      created_at: Date;
      updated_at: Date;
      message_count: number;
    }>(
      `
      UPDATE assistant_chats c
      SET title = $1, updated_at = NOW()
      WHERE c.chat_id = $2 AND c.user_id = $3 AND c.deleted_at IS NULL
      RETURNING
        c.chat_id,
        c.title,
        c.page_context,
        c.created_at,
        c.updated_at,
        (SELECT COUNT(*)::int FROM assistant_messages m WHERE m.chat_id = c.chat_id) AS message_count
      `,
      [parsed.data.title, parsed.data.chatId, counselorId],
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: 'Chat not found.' }, { status: 404 });
    }

    const chat = mapChatSummary(res.rows[0]);
    return NextResponse.json({ chat });
  } catch (err) {
    return apiFailure(err, 'Failed to rename assistant chat.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    let chatId = req.nextUrl.searchParams.get('chatId')?.trim() ?? '';
    if (!chatId) {
      const json = await readJson(req);
      const parsed = DeleteChatSchema.safeParse(json);
      if (parsed.success) {
        chatId = parsed.data.chatId;
      }
    }

    if (!chatId || chatId.length > 64) {
      return NextResponse.json({ error: 'Missing or invalid chatId.' }, { status: 400 });
    }

    const res = await appPool.query<{ chat_id: string }>(
      `
      UPDATE assistant_chats
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE chat_id = $1 AND user_id = $2 AND deleted_at IS NULL
      RETURNING chat_id
      `,
      [chatId, counselorId],
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: 'Chat not found.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, chatId: res.rows[0].chat_id });
  } catch (err) {
    return apiFailure(err, 'Failed to delete assistant chat.');
  }
}
