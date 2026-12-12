export type NlqIntentType =
  | 'student_filter'
  | 'section_comparison'
  | 'counselor_caseload'
  | 'school_summary'
  | 'course_catalog'
  | 'teacher_sections'
  | 'section_schedule'
  | 'calendar_days'
  | 'dropped_enrollments'
  | 'tardy_leaders'
  | 'gpa_ranking'
  | 'risk_model_summary'
  | 'subject_comparison'
  | 'subject_score_filter';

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
  subjectFilter?: string;
  subjectComparison?: {
    subjectA: string;
    subjectB: string;
    op: '>' | '<' | '>=' | '<=';
  };
  subjectScoreFilter?: {
    subject: string;
    op: ComparisonOp;
    score: number;
  };
  departmentFilter?: string;
  periodNumber?: number;
  sortDirection?: 'asc' | 'desc';
  calendarMode?: 'non_instructional' | 'monthly_counts';
  courseRankBy?: 'pass_rate' | 'mean_score' | 'enrollment';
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
  translatorMode: 'local-semantic' | 'openai' | 'gemini' | 'direct-sql';
  dbRole: string;
  executionMs: number;
  rowCount: number;
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  errorMessage?: string;
}
