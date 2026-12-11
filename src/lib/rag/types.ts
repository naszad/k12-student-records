export interface AssistantPageContext {
  pathname: string;
  studentNumber?: string;
  courseCode?: string;
  schoolId?: string;
}

export interface RagSourceItem {
  docId: string;
  docType: string;
  title: string;
  sourceRef: string;
  snippet: string;
  vectorScore: number;
  lexicalScore: number;
  rrfScore: number;
}

export interface AssistantSqlExecution {
  interpretedQuestion: string;
  appliedDefinitions: string[];
  sql: string;
  rowCount: number;
  executionMs: number;
  dbRole: string;
  translatorMode: string;
  columns: string[];
  previewRows: Record<string, unknown>[];
}

export interface AssistantActionLink {
  label: string;
  href: string;
  description?: string;
}

export interface AssistantSimilarStudent {
  studentNumber: string;
  fullName: string;
  gradeLevel: number;
  schoolName: string;
  riskTier: string;
  riskScore: number;
  cosineSimilarity: number;
}

export interface AssistantMessageParts {
  ragSources?: RagSourceItem[];
  sqlExecution?: AssistantSqlExecution | null;
  sqlExecutions?: AssistantSqlExecution[];
  actionLinks?: AssistantActionLink[];
  similarStudents?: AssistantSimilarStudent[];
  pageContext?: AssistantPageContext;
  rejected?: boolean;
  rejectionReason?: string;
}

export interface AssistantMessageDto {
  messageId: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  parts: AssistantMessageParts;
  metadata: Record<string, unknown>;
  createdAt: string;
  feedback?: 'positive' | 'neutral' | 'negative' | null;
}

export interface AssistantChatSummary {
  chatId: string;
  title: string;
  pageContext: AssistantPageContext;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}
