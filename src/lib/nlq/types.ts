export type NlqIntentType =
  | 'student_filter'
  | 'section_comparison'
  | 'counselor_caseload'
  | 'school_summary';

export type ComparisonOp = '>' | '>=' | '<' | '<=' | '=';

export type TimeWindow =
  | 'september_2025'
  | 'october_2025'
  | 'november_2025'
  | 'last_30_days'
  | 'ytd';

export interface InterpretedIntent {
  type: NlqIntentType;
  gradeLevels?: number[];
  schoolLevel?: 'k8' | 'high';
  schoolId?: 'ORG-K8-01' | 'ORG-HS-01';
  absenceFilter?: {
    window: TimeWindow;
    op: ComparisonOp;
    days: number;
    unexcusedOnly?: boolean;
  };
  attendanceRateFilter?: {
    window: 'last_30_days' | 'ytd';
    op: ComparisonOp;
    rate: number; // e.g., 0.85
  };
  academicFilter?: {
    mode: 'passing_all' | 'failing_count' | 'incomplete_only';
    op?: ComparisonOp;
    count?: number;
  };
  decliningCoursesFilter?: {
    op: ComparisonOp;
    count: number;
  };
  riskFilter?: {
    flaggedOnly?: boolean;
    minScore?: number;
  };
  courseCode?: string;
  limit?: number;
}

export interface NLQResponse {
  status: 'success' | 'rejected' | 'error';
  question: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  intent: InterpretedIntent | null;
  sql: string | null;
  boundedSql: string | null;
  translatorMode: 'local-semantic' | 'openai' | 'gemini';
  dbRole: string;
  executionMs: number;
  rowCount: number;
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  errorMessage?: string;
}
