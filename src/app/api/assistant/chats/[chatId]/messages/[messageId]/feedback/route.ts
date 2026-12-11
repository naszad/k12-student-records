import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminPool } from '@/db';

export const dynamic = 'force-dynamic';

const DEFAULT_USER_ID = 'USR-COUN-004';

const FeedbackBodySchema = z.object({
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  comment: z.string().trim().max(1000).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ chatId: string; messageId: string }> },
) {
  try {
    const { chatId, messageId } = await context.params;
    if (!chatId || chatId.length > 64 || !messageId || messageId.length > 64) {
      return NextResponse.json({ error: 'Invalid chatId or messageId.' }, { status: 400 });
    }

    const json = await req.json().catch(() => null);
    const parsed = FeedbackBodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid feedback payload.', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const existsRes = await adminPool.query<{ message_id: string }>(
      `
      SELECT m.message_id
      FROM assistant_messages m
      JOIN assistant_chats c ON c.chat_id = m.chat_id
      WHERE m.message_id = $1 AND m.chat_id = $2 AND c.deleted_at IS NULL
      LIMIT 1
      `,
      [messageId, chatId],
    );

    if (existsRes.rows.length === 0) {
      return NextResponse.json({ error: 'Assistant message not found.' }, { status: 404 });
    }

    const feedbackId = `FB-${crypto.randomUUID().slice(0, 12)}`;
    await adminPool.query(
      `
      INSERT INTO assistant_message_feedback (
        feedback_id, message_id, user_id, sentiment, comment, updated_at
      ) VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (message_id) DO UPDATE SET
        sentiment = EXCLUDED.sentiment,
        comment = EXCLUDED.comment,
        updated_at = NOW()
      `,
      [
        feedbackId,
        messageId,
        DEFAULT_USER_ID,
        parsed.data.sentiment,
        parsed.data.comment ?? null,
      ],
    );

    return NextResponse.json({
      ok: true,
      messageId,
      sentiment: parsed.data.sentiment,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save message feedback.' },
      { status: 500 },
    );
  }
}
