export interface LlmTranslationOutput {
  sql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  provider: 'openai' | 'gemini';
}

const SCHEMA_GUIDE = `
PostgreSQL 17 Schema Summary (read-only views & tables available to nlq_reader):
- v_student_attendance_summary(student_id, student_number, student_name, school_id, school_name, grade_level, prior_year_gpa, incoming_band, instructional_days_30d, attended_days_30d, missed_days_30d, unexcused_absences_30d, tardies_30d, attendance_rate_30d, sept_instructional_days, sept_missed_days, sept_unexcused_days, oct_missed_days, nov_missed_days, ytd_instructional_days, ytd_attended_days, ytd_missed_days, attendance_rate_ytd)
- v_active_enrollment_grade_trends(enrollment_id, student_id, section_id, section_code, school_id, course_id, course_code, course_title, subject, snapshot_count, latest_period_id, latest_score, latest_letter, previous_period_id, previous_score, score_delta, is_declining, is_passing, is_incomplete, missing_assignments)
- v_scenario1_at_risk_students(student_id, student_number, student_name, school_id, school_name, grade_level, attended_days_30d, instructional_days_30d, missed_days_30d, attendance_rate_30d, active_courses, declining_courses, failing_courses, incomplete_courses, mean_current_score, declining_course_details)
- v_scenario2_section_grade_equity(course_id, course_code, course_title, section_id, section_code, school_id, school_name, period_number, teacher_name, graded_students, mean_raw_score, median_score, stddev_score, mean_incoming_gpa, expected_mean_score, adjusted_residual, pass_rate_pct, count_a, count_b, count_c, count_d, count_f)
- v_latest_student_risk(assessment_id, run_id, as_of_date, model_version, student_id, student_number, student_name, school_id, school_name, grade_level, counselor_id, risk_score, is_flagged, flag_reason_summary)

Operational Rules:
- Reference date is demo_as_of_date() = 2025-11-14 (never CURRENT_DATE).
- "Passing everything" means >=1 active enrollment, 0 incomplete enrollments (COUNT(latest_score) = COUNT(*)), and MIN(latest_score) >= 60.00.
- "Declining course" means is_declining = TRUE (score_delta <= -5.00 across >=2 snapshots).
- Output JSON ONLY with keys: {"interpretedQuestion": string, "appliedDefinitions": string[], "sql": string}.
- SQL MUST be a single SELECT or WITH statement with NO comments and NO semicolons.
`;

export function getConfiguredLlmProvider(): 'openai' | 'gemini' | null {
  const provider = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase();
  if (provider === 'openai' && process.env.OPENAI_API_KEY) return 'openai';
  if (provider === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

export async function translateWithExternalLlm(
  question: string,
  ragContext?: string,
): Promise<LlmTranslationOutput | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  const contextSection = ragContext?.trim()
    ? `\nRetrieved District Knowledge Context:\n${ragContext.trim()}\n`
    : '';
  const userPrompt = `${SCHEMA_GUIDE}${contextSection}\nCounselor Question: ${question}`;

  if (provider === 'openai') {
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You translate K-12 counselor questions into safe read-only PostgreSQL SELECT queries.',
          },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as {
      sql: string;
      interpretedQuestion: string;
      appliedDefinitions?: string[];
    };
    return {
      sql: parsed.sql,
      interpretedQuestion: parsed.interpretedQuestion,
      appliedDefinitions: parsed.appliedDefinitions ?? [],
      provider: 'openai',
    };
  }

  if (provider === 'gemini') {
    const model = process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Gemini API returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) return null;
    const parsed = JSON.parse(content) as {
      sql: string;
      interpretedQuestion: string;
      appliedDefinitions?: string[];
    };
    return {
      sql: parsed.sql,
      interpretedQuestion: parsed.interpretedQuestion,
      appliedDefinitions: parsed.appliedDefinitions ?? [],
      provider: 'gemini',
    };
  }

  return null;
}

export async function synthesizeNarrativeWithExternalLlm(
  systemPrompt: string,
  userPrompt: string,
): Promise<{ text: string; provider: 'openai' | 'gemini' } | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  if (provider === 'openai') {
    const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? { text, provider: 'openai' } : null;
  }

  if (provider === 'gemini') {
    const model = process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { temperature: 0.2 },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Gemini API returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text ? { text, provider: 'gemini' } : null;
  }

  return null;
}

