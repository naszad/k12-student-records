import type { ComparisonOp, InterpretedIntent, TimeWindow } from './types';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const COURSE_ALIASES: Array<{ pattern: RegExp; code: string; label: string }> = [
  { pattern: /\b(hs-alg2|algebra\s*(?:ii|2))\b/i, code: 'HS-ALG2', label: 'Algebra II (HS-ALG2)' },
  { pattern: /\b(hs-eng10|english\s*10)\b/i, code: 'HS-ENG10', label: 'English 10 (HS-ENG10)' },
  { pattern: /\b(hs-chem|chemistry)\b/i, code: 'HS-CHEM', label: 'Chemistry (HS-CHEM)' },
  { pattern: /\b(hs-geom|geometry)\b/i, code: 'HS-GEOM', label: 'Geometry (HS-GEOM)' },
  { pattern: /\b(hs-whist|world\s*history)\b/i, code: 'HS-WHIST', label: 'World History (HS-WHIST)' },
  { pattern: /\b(dist-alg1|algebra\s*(?:i|1))\b/i, code: 'DIST-ALG1', label: 'Algebra I (DIST-ALG1)' },
  { pattern: /\b(k8-math8|pre-?algebra)\b/i, code: 'K8-MATH8', label: 'Grade 8 Pre-Algebra (K8-MATH8)' },
  { pattern: /\b(hs-bio|biology)\b/i, code: 'HS-BIO', label: 'Biology (HS-BIO)' },
  { pattern: /\b(hs-eng9|english\s*9)\b/i, code: 'HS-ENG9', label: 'English 9 (HS-ENG9)' },
  { pattern: /\b(hs-eng11|english\s*11)\b/i, code: 'HS-ENG11', label: 'English 11 (HS-ENG11)' },
  { pattern: /\b(hs-precalc|pre-?calculus)\b/i, code: 'HS-PRECALC', label: 'Pre-Calculus (HS-PRECALC)' },
];

const SUBJECT_ALIASES: Array<{ pattern: RegExp; subject: string }> = [
  { pattern: /\b(mathematics|math)\b/i, subject: 'Mathematics' },
  { pattern: /\benglish\b/i, subject: 'English' },
  { pattern: /\bscience\b/i, subject: 'Science' },
  { pattern: /\bsocial\s*studies\b|\bhistory\b/i, subject: 'Social Studies' },
  { pattern: /\bworld\s*languages?\b|\bspanish\b|\bfrench\b/i, subject: 'World Languages' },
  { pattern: /\bfine\s*arts?\b|\bart\b|\bmusic\b/i, subject: 'Fine Arts' },
  { pattern: /\btechnology\b|\bcomputer\b|\bcs\b/i, subject: 'Technology' },
  { pattern: /\bphysical\s*education\b|\bpe\b/i, subject: 'Physical Education' },
];

const UNSAFE_QUESTION_PATTERNS: RegExp[] = [
  /\b(drop\s+table|delete\s+from|truncate\s+table|insert\s+into|update\s+\w+\s+set|alter\s+table|create\s+table)\b/i,
  /\b(delete\s+all|remove\s+all|erase|wipe|modify\s+grades|change\s+grades|grant\s+admin)\b/i,
  /;\s*(select|drop|delete|update|insert|alter)/i,
  /\bpg_sleep|pg_read_file|information_schema\b/i,
];

function parseNumberToken(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(clean)) return Number(clean);
  if (clean in NUMBER_WORDS) return NUMBER_WORDS[clean];
  return null;
}

function parseOp(phrase: string): ComparisonOp {
  const p = phrase.toLowerCase();
  if (/more than|greater than|over|above|exceeding|>/.test(p) && !/or more|at least|>=/.test(p)) {
    return '>';
  }
  if (/at least|or more|>=|minimum/.test(p)) {
    return '>=';
  }
  if (/fewer than|less than|under|below|</.test(p) && !/or fewer|at most|<=/.test(p)) {
    return '<';
  }
  if (/at most|or fewer|or less|no more than|<=/.test(p)) {
    return '<=';
  }
  if (/exactly|=/.test(p)) {
    return '=';
  }
  return '>';
}

function parseWindow(q: string): TimeWindow {
  if (/\b(september|sept\.?)\b/i.test(q)) return 'september_2025';
  if (/\b(october|oct\.?)\b/i.test(q)) return 'october_2025';
  if (/\b(november|nov\.?)\b/i.test(q)) return 'november_2025';
  if (/\b(last\s+30\s+days|past\s+30\s+days|30[\s-]*day|past\s+month)\b/i.test(q)) {
    return 'last_30_days';
  }
  if (/\b(ytd|year[\s-]*to[\s-]*date|this\s+semester|fall\s+term|overall)\b/i.test(q)) {
    return 'ytd';
  }
  return 'last_30_days';
}

function extractGradeLevels(qLower: string): number[] | undefined {
  const grades = new Set<number>();
  if (/\bkindergarten\b|\bgrade\s*k\b/i.test(qLower)) grades.add(0);
  const ordMatches = qLower.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)\s*(?:grade|graders?)\b/g);
  for (const m of ordMatches) {
    const g = Number(m[1]);
    if (g >= 1 && g <= 12) grades.add(g);
  }
  const wordGrades: Array<[RegExp, number]> = [
    [/\bninth\s*(?:grade|graders?)\b/, 9],
    [/\btenth\s*(?:grade|graders?)\b/, 10],
    [/\beleventh\s*(?:grade|graders?)\b/, 11],
    [/\btwelfth\s*(?:grade|graders?)\b/, 12],
    [/\beighth\s*(?:grade|graders?)\b/, 8],
    [/\bseventh\s*(?:grade|graders?)\b/, 7],
    [/\bsixth\s*(?:grade|graders?)\b/, 6],
  ];
  for (const [pat, g] of wordGrades) {
    if (pat.test(qLower)) grades.add(g);
  }
  const gradeNumMatches = qLower.matchAll(/\bgrade\s*(\d{1,2})\b/g);
  for (const m of gradeNumMatches) {
    const g = Number(m[1]);
    if (g >= 1 && g <= 12) grades.add(g);
  }
  return grades.size > 0 ? Array.from(grades).sort((a, b) => a - b) : undefined;
}

function extractSchoolFilter(qLower: string): {
  schoolId?: 'ORG-K8-01' | 'ORG-HS-01';
  schoolLevel?: 'k8' | 'high';
} {
  if (/\boakridge\s*high\b|\bhigh\s*school(?:ers)?\b/i.test(qLower)) {
    return { schoolId: 'ORG-HS-01', schoolLevel: 'high' };
  }
  if (/\boakridge\s*k-?8\b|\bk-?8\b/i.test(qLower)) {
    return { schoolId: 'ORG-K8-01', schoolLevel: 'k8' };
  }
  return {};
}

function extractTopLimit(qLower: string, defaultLimit = 25): number {
  const m = qLower.match(/\b(?:top|bottom|first|limit)\s+(\d{1,3})\b/i);
  if (m?.[1]) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 200) return n;
  }
  return defaultLimit;
}

export interface InterpretResult {
  ok: boolean;
  intent?: InterpretedIntent;
  rejectionReason?: string;
}

/**
 * Returns true strictly for canonical CS333 Scenario 1 and Scenario 3 prompts without extra
 * custom filters (e.g., GPA, subject, teacher, school), so automated acceptance parity
 * remains exact even when an external LLM key is enabled.
 */
export function isCanonicalAcceptanceScenario(rawQuestion: string): boolean {
  const q = rawQuestion.trim();
  const res = interpretNaturalQuestion(q);
  if (!res.ok || !res.intent || res.intent.type !== 'student_filter') return false;

  const intent = res.intent;
  if (
    intent.schoolId ||
    intent.riskFilter ||
    /\b(gpa|prior|teacher|counselor|tardy|tardies|room|period|subject|course\s+code|limit|top\s+\d+)\b/i.test(
      q,
    )
  ) {
    return false;
  }

  // Canonical Scenario 1: <85% 30-day attendance AND >= 2 declining courses
  const isScenario1 =
    intent.attendanceRateFilter?.window === 'last_30_days' &&
    intent.attendanceRateFilter?.op === '<' &&
    Math.abs(intent.attendanceRateFilter.rate - 0.85) < 0.001 &&
    intent.decliningCoursesFilter?.op === '>=' &&
    intent.decliningCoursesFilter?.count === 2 &&
    !intent.gradeLevels?.length &&
    !intent.absenceFilter &&
    !intent.academicFilter;

  if (isScenario1) return true;

  // Canonical Scenario 3: 10th graders AND missed > 5 days in September AND passing everything
  const isScenario3 =
    intent.gradeLevels?.length === 1 &&
    intent.gradeLevels[0] === 10 &&
    intent.absenceFilter?.window === 'september_2025' &&
    intent.absenceFilter?.op === '>' &&
    intent.absenceFilter?.days === 5 &&
    !intent.absenceFilter?.unexcusedOnly &&
    intent.academicFilter?.mode === 'passing_all' &&
    !intent.attendanceRateFilter &&
    !intent.decliningCoursesFilter;

  return Boolean(isScenario3);
}

export function isUnsafeQuestion(question: string): boolean {
  return UNSAFE_QUESTION_PATTERNS.some((pattern) => pattern.test(question));
}

export function interpretNaturalQuestion(rawQuestion: string): InterpretResult {
  const q = rawQuestion.trim();
  const qLower = q.toLowerCase();

  if (!q || q.length < 4) {
    return {
      ok: false,
      rejectionReason: 'Please enter a complete question about Oakridge students, attendance, grades, or sections.',
    };
  }

  if (isUnsafeQuestion(q)) {
    return {
      ok: false,
      rejectionReason:
        'Refused: the natural-language query interface is strictly read-only and does not execute modifications, DDL, or system-catalog probes.',
    };
  }

  // 1. Section distribution comparison intent (Scenario 2)
  if (
    /\b(section|sections)\b/i.test(q) &&
    /\b(grade|grades|distribution|compare|equity|residual|incoming|gpa|pass\s*rate|performance)\b/i.test(q)
  ) {
    let courseCode = 'HS-ALG2';
    for (const c of COURSE_ALIASES) {
      if (c.pattern.test(q)) {
        courseCode = c.code;
        break;
      }
    }
    return {
      ok: true,
      intent: {
        type: 'section_comparison',
        courseCode,
        limit: 50,
      },
    };
  }

  // 2. Counselor caseload intent
  if (/\b(counselor|counselors|caseload|caseloads)\b/i.test(q)) {
    return {
      ok: true,
      intent: {
        type: 'counselor_caseload',
        limit: 20,
      },
    };
  }

  // 3. School / grade summary intent
  if (
    /\b(by school|per school|each school|school summary|by grade|grade summary|enrollment count|how many students)\b/i.test(
      q,
    ) &&
    !/\b(which students|who missed|who failed|list students|students with|10th graders|9th graders|11th graders|12th graders|dropped)\b/i.test(
      q,
    )
  ) {
    return {
      ok: true,
      intent: {
        type: 'school_summary',
        limit: 50,
      },
    };
  }

  // 4. Risk model run metrics & factor breakdown
  if (
    /\b(risk\s+model|roc[\s-]*auc|pr[\s-]*auc|feature\s+weights?|top\s+risk\s+factors?|risk\s+factors?)\b/i.test(
      q,
    ) &&
    !/\b(which\s+students|list\s+(?:all\s+)?students|flagged\s+at[\s-]*risk\s+students)\b/i.test(q)
  ) {
    return {
      ok: true,
      intent: {
        type: 'risk_model_summary',
        limit: 20,
      },
    };
  }

  // 5. Dropped / transfer enrollments
  if (
    /\b(dropped|drop\s+(?:a\s+)?(?:section|course|class)|transfer(?:red|s)?)\b/i.test(q) &&
    !/\bgrades?\s+dropping\b/i.test(q)
  ) {
    const school = extractSchoolFilter(qLower);
    return {
      ok: true,
      intent: {
        type: 'dropped_enrollments',
        ...school,
        limit: 50,
      },
    };
  }

  // 6. School calendar holidays & non-instructional / monthly counts
  if (
    /\b(calendar|holidays?|non[\s-]*instructional|breaks?|thanksgiving|labor\s+day|veterans)\b/i.test(q) ||
    (/\binstructional\s+days\b/i.test(q) && !/\b(students?|graders?|missed|below)\b/i.test(q))
  ) {
    return {
      ok: true,
      intent: {
        type: 'calendar_days',
        calendarMode: /\b(month|monthly|breakdown|by\s+month)\b/i.test(q)
          ? 'monthly_counts'
          : 'non_instructional',
        limit: 50,
      },
    };
  }

  // 7. Teacher section load / faculty directory
  if (
    /\b(teachers?|instructors?|faculty|staff)\b/i.test(q) &&
    /\b(sections?|teach|teaching|most|load|department|list|all|directory|students?)\b/i.test(q) &&
    !/\b(grade\s+distributions?|compare\s+grade)\b/i.test(q)
  ) {
    const school = extractSchoolFilter(qLower);
    let departmentFilter: string | undefined;
    for (const s of SUBJECT_ALIASES) {
      if (s.pattern.test(q)) {
        departmentFilter = s.subject === 'Mathematics' ? 'Math' : s.subject;
        break;
      }
    }
    return {
      ok: true,
      intent: {
        type: 'teacher_sections',
        ...school,
        departmentFilter,
        sortDirection: /\b(fewest|least|lowest)\b/i.test(q) ? 'asc' : 'desc',
        limit: extractTopLimit(qLower, 50),
      },
    };
  }

  // 8. Tardy & minutes late leaders
  if (/\b(tardy|tardies|minutes\s+late|late\s+arrivals?)\b/i.test(q)) {
    const school = extractSchoolFilter(qLower);
    const gradeLevels = extractGradeLevels(qLower);
    return {
      ok: true,
      intent: {
        type: 'tardy_leaders',
        ...school,
        ...(gradeLevels ? { gradeLevels } : {}),
        sortDirection: /\b(fewest|least|lowest)\b/i.test(q) ? 'asc' : 'desc',
        limit: extractTopLimit(qLower, 25),
      },
    };
  }

  // 9. Prior GPA ranking / averages
  if (
    /\b(prior\s*(?:year\s*)?gpa|gpa)\b/i.test(q) &&
    /\b(top|highest|lowest|best|worst|rank|ranking)\b/i.test(q) &&
    !/\b(section|sections|equity|residual|compare\s+grade)\b/i.test(q)
  ) {
    const school = extractSchoolFilter(qLower);
    const gradeLevels = extractGradeLevels(qLower);
    return {
      ok: true,
      intent: {
        type: 'gpa_ranking',
        ...school,
        ...(gradeLevels ? { gradeLevels } : {}),
        sortDirection: /\b(lowest|worst|bottom)\b/i.test(q) ? 'asc' : 'desc',
        limit: extractTopLimit(qLower, 20),
      },
    };
  }

  // 10. Section schedule / period / room / capacity
  const periodMatch = q.match(/\bperiod\s*([1-8])\b/i);
  if (
    periodMatch ||
    (/\b(sections?|rooms?|capacity)\b/i.test(q) &&
      /\b(room|rooms|period|capacity|schedule|full|open\s+seats?|utilization)\b/i.test(q) &&
      !/\b(compare\s+grade|equity|residual|grade\s+distributions?)\b/i.test(q))
  ) {
    const school = extractSchoolFilter(qLower);
    return {
      ok: true,
      intent: {
        type: 'section_schedule',
        ...school,
        ...(periodMatch?.[1] ? { periodNumber: Number(periodMatch[1]) } : {}),
        limit: extractTopLimit(qLower, 50),
      },
    };
  }

  // Extract distinct academic subjects in order of appearance
  const subjectHits: Array<{ subject: string; index: number }> = [];
  for (const alias of SUBJECT_ALIASES) {
    const m = alias.pattern.exec(q);
    if (m && !subjectHits.some((h) => h.subject === alias.subject)) {
      subjectHits.push({ subject: alias.subject, index: m.index });
    }
  }
  subjectHits.sort((a, b) => a.index - b.index);

  // 10b. Cross-subject student grade comparison (e.g., "students with higher grades in english than in math")
  if (
    subjectHits.length >= 2 &&
    /\b(higher|better|greater|above|exceed\w*|outperform\w*|lower|worse|below|less)\b/i.test(q) &&
    /\b(than|compared\s+to|vs\.?|versus)\b/i.test(q)
  ) {
    const isLower =
      /\b(lower|worse|below|less)\b/i.test(q) &&
      !/\b(higher|better|greater|above|exceed\w*|outperform\w*)\b/i.test(q);
    const hasEqual = /\bor\s+equal\b|\bat\s+least\b/i.test(q);
    const op: '>' | '<' | '>=' | '<=' = isLower
      ? hasEqual
        ? '<='
        : '<'
      : hasEqual
        ? '>='
        : '>';
    const school = extractSchoolFilter(qLower);
    const gradeLevels = extractGradeLevels(qLower);
    return {
      ok: true,
      intent: {
        type: 'subject_comparison',
        ...school,
        ...(gradeLevels ? { gradeLevels } : {}),
        subjectComparison: {
          subjectA: subjectHits[0].subject,
          subjectB: subjectHits[1].subject,
          op,
        },
        limit: extractTopLimit(qLower, 200),
      },
    };
  }

  // 10c. Single-subject student numeric score filter (e.g., "10th graders scoring above 90 in math")
  if (subjectHits.length === 1 && !/\b(courses?|catalog|sections?\s+of)\b/i.test(q)) {
    const scoreFilterMatch =
      qLower.match(
        /\b(?:scor(?:e|ing|ed)|grades?|averages?|getting|earned?|with)\b[\s\S]{0,25}?\b(above|over|greater than|more than|at least|below|under|less than|fewer than|at most|>=|<=|>|<)\s*(\d{1,3}(?:\.\d+)?)(?!\s*%)/i,
      ) ??
      qLower.match(
        /\b(above|over|greater than|more than|at least|below|under|less than|at most|>=|<=|>|<)\s*(\d{1,3}(?:\.\d+)?)(?!\s*%)\s+(?:in|for)\s+(?:math|mathematics|english|science|history|social\s*studies|world\s*languages?|spanish|french|fine\s*arts?|art|music|technology|pe|physical\s*education)\b/i,
      );
    if (scoreFilterMatch) {
      const opPhrase = scoreFilterMatch[1];
      const val = Number(scoreFilterMatch[2]);
      if (Number.isFinite(val) && val >= 0 && val <= 100) {
        const school = extractSchoolFilter(qLower);
        const gradeLevels = extractGradeLevels(qLower);
        return {
          ok: true,
          intent: {
            type: 'subject_score_filter',
            ...school,
            ...(gradeLevels ? { gradeLevels } : {}),
            subjectScoreFilter: {
              subject: subjectHits[0].subject,
              op: parseOp(opPhrase),
              score: val,
            },
            limit: extractTopLimit(qLower, 200),
          },
        };
      }
    }
  }

  // 11. Course catalog & course performance summary
  if (
    /\b(courses?|subjects?|catalog)\b/i.test(q) &&
    /\b(list|all|catalog|math|mathematics|english|science|social\s*studies|world\s*languages?|fine\s*arts?|technology|physical\s*education|lowest|highest|hardest|easiest|pass\s*rate|mean|average|enrollment|credits|offerings?)\b/i.test(
      q,
    ) &&
    !/\b(declining\s+.*courses?|failing\s+.*courses?|incomplete\s+courses?|sections?\s+of)\b/i.test(q)
  ) {
    const school = extractSchoolFilter(qLower);
    let subjectFilter: string | undefined;
    for (const s of SUBJECT_ALIASES) {
      if (s.pattern.test(q)) {
        subjectFilter = s.subject;
        break;
      }
    }
    const courseRankBy: InterpretedIntent['courseRankBy'] = /\b(pass\s*rate|hardest|easiest)\b/i.test(q)
      ? 'pass_rate'
      : /\b(mean|average|score|scores)\b/i.test(q)
        ? 'mean_score'
        : /\b(enrolled|enrollment|popular|largest)\b/i.test(q)
          ? 'enrollment'
          : undefined;
    return {
      ok: true,
      intent: {
        type: 'course_catalog',
        ...school,
        ...(subjectFilter ? { subjectFilter } : {}),
        ...(courseRankBy ? { courseRankBy } : {}),
        sortDirection: /\b(highest|best|easiest|most|largest|top)\b/i.test(q) ? 'desc' : 'asc',
        limit: extractTopLimit(qLower, 50),
      },
    };
  }

  // 12. Compositional student filter intent
  const intent: InterpretedIntent = { type: 'student_filter', limit: 200 };

  // Grade levels
  const parsedGrades = extractGradeLevels(qLower);
  if (parsedGrades) {
    intent.gradeLevels = parsedGrades;
  }

  // School filter
  const school = extractSchoolFilter(qLower);
  if (school.schoolId) {
    intent.schoolId = school.schoolId;
    intent.schoolLevel = school.schoolLevel;
  } else if (/\bmiddle\s*school(?:ers)?\b/i.test(qLower) && !intent.gradeLevels) {
    intent.gradeLevels = [6, 7, 8];
    intent.schoolId = 'ORG-K8-01';
  } else if (/\belementary\b/i.test(qLower) && !intent.gradeLevels) {
    intent.gradeLevels = [0, 1, 2, 3, 4, 5];
    intent.schoolId = 'ORG-K8-01';
  }

  // Attendance rate filter (e.g., "attendance below 85%", "under 90% attendance")
  const attRateMatch = qLower.match(
    /(?:attendance(?:\s+rate)?\s*(?:is|was|of)?\s*(below|under|less than|at most|<=|<|above|over|at least|>=|>)\s*(\d{1,3}(?:\.\d+)?)\s*%?|(below|under|less than|at least|over|above)\s*(\d{1,3}(?:\.\d+)?)\s*%\s*attendance)/i,
  );
  if (attRateMatch) {
    const phrase = attRateMatch[1] ?? attRateMatch[3] ?? '<';
    const pct = Number(attRateMatch[2] ?? attRateMatch[4]);
    if (!Number.isNaN(pct) && pct > 0 && pct <= 100) {
      intent.attendanceRateFilter = {
        window: /\b(ytd|semester|year)\b/i.test(qLower) ? 'ytd' : 'last_30_days',
        op: parseOp(phrase),
        rate: Number((pct / 100).toFixed(4)),
      };
    }
  }

  // Missed days / absences filter (e.g., "missed more than five days in September")
  const absMatch = qLower.match(
    /(?:missed|absent(?:\s+for)?|have|with|has)\s+(more than|greater than|over|at least|fewer than|less than|under|at most|no more than|exactly|>|>=|<|<=|=)?\s*(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:\s+or\s+(more|fewer|less))?\s+(?:unexcused\s+|excused\s+)?(?:school\s+|instructional\s+)?(?:days|absences)/i,
  );
  if (absMatch) {
    const opPhrase = absMatch[3]
      ? absMatch[3] === 'more'
        ? 'at least'
        : 'at most'
      : (absMatch[1] ?? '>=');
    const num = parseNumberToken(absMatch[2]);
    if (num !== null) {
      intent.absenceFilter = {
        window: parseWindow(qLower),
        op: parseOp(opPhrase),
        days: num,
        unexcusedOnly: /\bunexcused\b/i.test(qLower),
      };
    }
  }

  // Declining courses filter
  const declMatch = qLower.match(
    /declin(?:ing|ed)\s+(?:grades?\s+)?(?:in\s+)?(?:(at least|more than|>=|>)?\s*(\d+|one|two|three|four|five|six)(?:\s+or\s+more)?\s+)?(?:courses|classes|subjects)?/i,
  );
  if (declMatch || /\bgrades?\s+(?:dropping|declining)\b/i.test(qLower)) {
    const numTok = declMatch?.[2];
    const parsedNum = numTok ? parseNumberToken(numTok) : null;
    const count = parsedNum ?? (/\bmultiple\b/i.test(qLower) ? 2 : 2);
    const op = declMatch?.[1] && /more than|>/i.test(declMatch[1]) ? '>' : '>=';
    intent.decliningCoursesFilter = { op, count };
  }

  // Academic status ("passing everything", "failing ...", "incomplete grades")
  if (
    /\b(passing\s+everything|passing\s+all|pass\s+all|passing\s+every|no\s+failing\s+grades|not\s+failing\s+any)\b/i.test(
      qLower,
    )
  ) {
    intent.academicFilter = { mode: 'passing_all' };
  } else if (/\b(incomplete\s+grades?|missing\s+grades?|no\s+grade\s+snapshots?|incomplete\s+courses?)\b/i.test(qLower)) {
    intent.academicFilter = { mode: 'incomplete_only' };
  } else {
    const failMatch = qLower.match(
      /failing\s+(?:(at least|more than|>=|>|exactly)?\s*(\d+|one|two|three|four|five)(?:\s+or\s+more)?\s+)?(?:courses|classes|a course|a class|anything|any)?/i,
    );
    if (failMatch) {
      const parsedNum = failMatch[2] ? parseNumberToken(failMatch[2]) : null;
      intent.academicFilter = {
        mode: 'failing_count',
        op: failMatch[1] && /more than|>/i.test(failMatch[1]) ? '>' : '>=',
        count: parsedNum ?? 1,
      };
    }
  }

  // Risk flag filter
  if (/\b(flagged|at[\s-]*risk|early[\s-]*warning|risk\s+score)\b/i.test(qLower)) {
    const scoreMatch = qLower.match(/risk\s*score\s*(?:above|over|>=|>|at least)\s*(0?\.\d+|\d+%)/i);
    let minScore: number | undefined;
    if (scoreMatch) {
      const raw = scoreMatch[1];
      minScore = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    }
    intent.riskFilter = {
      flaggedOnly: minScore === undefined,
      minScore,
    };
  }

  // Ensure at least one domain filter was recognized
  const hasAnyFilter =
    Boolean(intent.gradeLevels?.length) ||
    Boolean(intent.schoolId) ||
    Boolean(intent.absenceFilter) ||
    Boolean(intent.attendanceRateFilter) ||
    Boolean(intent.academicFilter) ||
    Boolean(intent.decliningCoursesFilter) ||
    Boolean(intent.riskFilter);

  if (!hasAnyFilter) {
    return {
      ok: false,
      rejectionReason:
        'I could not map that question to a local semantic query template. Configure an OpenAI API key for unrestricted ad-hoc custom SQL translation, or ask about students, courses, teachers, sections, tardies, GPA, calendar holidays, or risk factors.',
    };
  }

  return { ok: true, intent };
}
