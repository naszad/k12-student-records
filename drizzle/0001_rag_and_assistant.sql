CREATE TABLE IF NOT EXISTS "rag_documents" (
	"doc_id" varchar(64) PRIMARY KEY NOT NULL,
	"doc_type" varchar(32) NOT NULL,
	"title" varchar(200) NOT NULL,
	"source_ref" varchar(160) NOT NULL,
	"content" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tsv" tsvector GENERATED ALWAYS AS (
		setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
		setweight(to_tsvector('english', coalesce("content", '')), 'B')
	) STORED,
	"embedding" vector(64) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_chats" (
	"chat_id" varchar(64) PRIMARY KEY NOT NULL,
	"title" varchar(120) DEFAULT 'New conversation' NOT NULL,
	"user_id" varchar(64) DEFAULT 'USR-COUN-004' NOT NULL REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action,
	"page_context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_messages" (
	"message_id" varchar(64) PRIMARY KEY NOT NULL,
	"chat_id" varchar(64) NOT NULL REFERENCES "public"."assistant_chats"("chat_id") ON DELETE cascade ON UPDATE no action,
	"role" varchar(16) NOT NULL,
	"content" text NOT NULL,
	"parts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_assistant_messages_role" CHECK ("role" IN ('user', 'assistant'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_message_feedback" (
	"feedback_id" varchar(64) PRIMARY KEY NOT NULL,
	"message_id" varchar(64) NOT NULL UNIQUE REFERENCES "public"."assistant_messages"("message_id") ON DELETE cascade ON UPDATE no action,
	"user_id" varchar(64) DEFAULT 'USR-COUN-004' NOT NULL REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action,
	"sentiment" varchar(16) NOT NULL,
	"comment" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_assistant_feedback_sentiment" CHECK ("sentiment" IN ('positive', 'neutral', 'negative'))
);
