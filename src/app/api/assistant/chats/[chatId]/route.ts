import { apiFailure, counselorId, normalizePageContext } from '@/lib/api';
import { type NextRequest, NextResponse } from 'next/server';
import { appPool } from '@/db';
import type {
  AssistantChatSummary,
  AssistantMessageDto,
  AssistantMessageParts,
} from '@/lib/rag/types';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ chatId: string }> },
) {
  try {
    const { chatId } = await context.params;
    if (!chatId || chatId.length > 64) {
      return NextResponse.json({ error: 'Invalid chatId.' }, { status: 400 });
    }

    const chatRes = await appPool.query<{
      chat_id: string;
      title: string;
      page_context: unknown;
      created_at: Date;
      updated_at: Date;
    }>(
      `
      SELECT chat_id, title, page_context, created_at, updated_at
      FROM assistant_chats
      WHERE chat_id = $1 AND user_id = $2 AND deleted_at IS NULL
      LIMIT 1
      `,
      [chatId, counselorId],
    );

    if (chatRes.rows.length === 0) {
      return NextResponse.json({ error: 'Chat not found.' }, { status: 404 });
    }

    const msgRes = await appPool.query<{
      message_id: string;
      chat_id: string;
      role: 'user' | 'assistant';
      content: string;
      parts: AssistantMessageParts | null;
      metadata: Record<string, unknown> | null;
      created_at: Date;
      sentiment: 'positive' | 'neutral' | 'negative' | null;
    }>(
      `
      SELECT
        m.message_id,
        m.chat_id,
        m.role,
        m.content,
        m.parts,
        m.metadata,
        m.created_at,
        f.sentiment
      FROM assistant_messages m
      LEFT JOIN assistant_message_feedback f ON f.message_id = m.message_id
      WHERE m.chat_id = $1
      ORDER BY m.created_at ASC, m.message_id ASC
      `,
      [chatId],
    );

    const messages: AssistantMessageDto[] = msgRes.rows.map((m) => ({
      messageId: m.message_id,
      chatId: m.chat_id,
      role: m.role,
      content: m.content,
      parts: m.parts ?? {},
      metadata: m.metadata ?? {},
      createdAt: new Date(m.created_at).toISOString(),
      feedback: m.sentiment ?? null,
    }));

    const row = chatRes.rows[0];
    const chat: AssistantChatSummary = {
      chatId: row.chat_id,
      title: row.title,
      pageContext: normalizePageContext(row.page_context),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      messageCount: messages.length,
    };

    return NextResponse.json({ chat, messages });
  } catch (err) {
    return apiFailure(err, 'Failed to load assistant chat.');
  }
}
