import { correctIdsFor, isAnswerCorrect, isGradable } from "../testReview.ts";
import type { QuestionFormat, QuestionInput } from "@/types/questions";
import type { FRQTemplate, FRQTemplateQuestion } from "@/types/frq";

export type AnalyticsSource = {
  kind: "mcq" | "article" | "frq";
  subject: string;
  unitId: string;
  id: string;
};
export type ArticleSource = Omit<AnalyticsSource, "kind">;
export type QuestionSnapshot = {
  order?: number;
  id: string;
  version: string;
  label: string;
  prompt: string;
  type: string;
  options: {
    id: string;
    label: string;
    text: string;
    correct: boolean;
    input?: QuestionInput;
  }[];
  gradable: boolean;
  maximum: number;
  rubric: {
    partId: string;
    title?: string;
    promptInput?: QuestionInput;
    criteria: {
      id: string;
      points: number;
      descriptionInput?: QuestionInput;
    }[];
  }[];
  promptInput?: QuestionInput;
  contentInput?: QuestionInput;
  explanationInput?: QuestionInput;
  topic?: string;
  skill?: string;
};
export type SourceSnapshot = {
  source: AnalyticsSource;
  label: string;
  questions: QuestionSnapshot[];
};
export type ResponseRecord = {
  questionId: string;
  version: string;
  choices: string[];
  correct: boolean | null;
  activeMs: number | null;
};
export type AnalyticsAttempt = {
  id: string;
  uid: string;
  submittedAt: number;
  responses: ResponseRecord[];
  submissionId?: string;
};
export type Grade = {
  grades?: {
    questionId: string;
    criteria: { criterionId: string; points: number }[];
  }[];
  score?: string;
};
export const canViewAnalytics = (role: unknown) =>
  role === "admin" || role === "member" || role === "grader";

export function numericalQuestions<T extends { question: QuestionSnapshot }>(
  rows: T[],
): T[] {
  const number = (q: QuestionSnapshot) =>
    q.order ?? Number(/Question (\d+)/.exec(q.label)?.[1] ?? 0);
  return [...rows].sort(
    (a, b) =>
      number(a.question) - number(b.question) ||
      a.question.label.localeCompare(b.question.label, undefined, {
        numeric: true,
      }),
  );
}

/** Canonical version content excludes presentation-only editor metadata. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}
const input = (value: unknown) => {
  const v =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return { value: v.value ?? "", files: v.files ?? [] };
};
export const mcqVersionContent = (q: QuestionFormat) => ({
  type: q.type,
  question: input(q.question),
  content: input(q.content),
  options: (q.options ?? []).map((o) => ({ id: o.id, value: input(o.value) })),
  answers: q.answers ?? [],
});
export const frqVersionContent = (t: FRQTemplate, q: FRQTemplateQuestion) => ({
  directions: t.directions,
  directionsFiles: t.directionsFiles ?? [],
  question: q,
});

// Legacy identity is seeded before editing. Explicit IDs then survive edits/reorder.
const legacyKey = (s: string) => {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ s.charCodeAt(i);
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
};
export function withQuestionIds(questions: QuestionFormat[]): QuestionFormat[] {
  const used = new Set<string>();
  return questions.map((q) => {
    const base =
      q.analyticsId ?? `legacy-${legacyKey(canonical(mcqVersionContent(q)))}`;
    let id = base;
    let n = 1;
    while (used.has(id)) id = `${base}-${n++}`;
    used.add(id);
    return { ...q, analyticsId: id };
  });
}
export function mcqSnapshot(
  q: QuestionFormat,
  id: string,
  version: string,
  label: string,
): QuestionSnapshot {
  const correct = correctIdsFor(q);
  return {
    id,
    version,
    label,
    prompt: q.question?.value ?? "",
    promptInput: input(q.question) as QuestionInput,
    contentInput: input(q.content) as QuestionInput,
    explanationInput: input(q.explanation) as QuestionInput,
    topic: q.topic ?? "",
    skill: q.skill ?? "",
    type: q.type,
    gradable: isGradable(q),
    maximum: 1,
    rubric: [],
    options: (q.options ?? []).map((o, i) => ({
      id: o.id,
      label: String.fromCharCode(65 + i),
      text: o.value?.value ?? "",
      input: input(o.value) as QuestionInput,
      correct: correct.includes(o.id),
    })),
  };
}
export function mcqResponse(
  q: QuestionFormat,
  snapshot: QuestionSnapshot,
  choices: string[],
  activeMs: number | null,
): ResponseRecord {
  if (
    new Set(choices).size !== choices.length ||
    choices.some((id) => !snapshot.options.some((o) => o.id === id)) ||
    (q.type === "mcq" && choices.length > 1)
  )
    throw new Error("Invalid answer choices");
  return {
    questionId: snapshot.id,
    version: snapshot.version,
    choices,
    correct: snapshot.gradable ? isAnswerCorrect(q, choices) : null,
    activeMs,
  };
}
export const median = (values: number[]) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.floor(s.length / 2);
  return s.length % 2 ? s[i]! : (s[i - 1]! + s[i]!) / 2;
};
export const percentage = (n: number, d: number) => (d ? (n / d) * 100 : null);

export function questionScore(
  question: QuestionSnapshot,
  grade: Grade,
): number | null {
  if (!question.rubric.length || !Array.isArray(grade.grades)) return null;
  let score = 0;
  for (const part of question.rubric) {
    const stored = grade.grades.filter((g) => g.questionId === part.partId);
    if (stored.length !== 1 || !Array.isArray(stored[0]!.criteria)) return null;
    for (const criterion of part.criteria) {
      const entries = stored[0]!.criteria.filter(
        (c) => c.criterionId === criterion.id,
      );
      const points = entries[0]?.points;
      if (
        entries.length !== 1 ||
        typeof points !== "number" ||
        !Number.isFinite(points) ||
        points < 0 ||
        points > criterion.points
      )
        return null;
      score += points;
    }
  }
  return score;
}
export function summarize(
  questions: QuestionSnapshot[],
  attempts: AnalyticsAttempt[],
  filter: {
    mode: "first" | "all";
    start: number;
    end: number;
    grades?: Record<string, Grade>;
  },
) {
  const first = new Set<string>();
  const rows = questions.map((q) => ({
    question: q,
    responses: 0,
    correct: 0,
    incorrect: 0,
    unanswered: 0,
    accuracy: null as number | null,
    students: 0,
    medianMs: null as number | null,
    timed: 0,
    averageScore: null as number | null,
    averagePercent: null as number | null,
    choices: q.options.map((o) => ({ ...o, count: 0, percent: 0 })),
    distribution: [] as { score: number; count: number; percent: number }[],
  }));
  const times = new Map<string, number[]>();
  const students = new Map<string, Set<string>>();
  const scores = new Map<string, number[]>();
  for (const attempt of [...attempts].sort(
    (a, b) => a.submittedAt - b.submittedAt || a.id.localeCompare(b.id),
  )) {
    for (const response of attempt.responses) {
      const row = rows.find(
        (r) =>
          r.question.id === response.questionId &&
          r.question.version === response.version,
      );
      if (!row) continue;
      const key = canonical([row.question.id, row.question.version]);
      const learner = canonical([attempt.uid, key]);
      if (filter.mode === "first" && first.has(learner)) continue;
      first.add(learner);
      if (
        attempt.submittedAt < filter.start ||
        attempt.submittedAt >= filter.end
      )
        continue;
      const frq = row.question.type === "frq";
      const grade = attempt.submissionId
        ? filter.grades?.[attempt.submissionId]
        : undefined;
      const score = frq && grade ? questionScore(row.question, grade) : null;
      if (frq ? score === null : response.correct === null) continue;
      row.responses++;
      const set = students.get(key) ?? new Set<string>();
      set.add(attempt.uid);
      students.set(key, set);
      if (frq) {
        const list = scores.get(key) ?? [];
        list.push(score!);
        scores.set(key, list);
      } else {
        if (response.correct) row.correct++;
        else row.incorrect++;
        if (!response.choices.length) row.unanswered++;
        for (const choice of row.choices)
          if (response.choices.includes(choice.id)) choice.count++;
      }
      if (
        typeof response.activeMs === "number" &&
        Number.isFinite(response.activeMs) &&
        response.activeMs >= 0
      ) {
        const list = times.get(key) ?? [];
        list.push(response.activeMs);
        times.set(key, list);
      }
    }
  }
  for (const row of rows) {
    const key = canonical([row.question.id, row.question.version]);
    const list = times.get(key) ?? [];
    const values = scores.get(key) ?? [];
    row.students = students.get(key)?.size ?? 0;
    row.timed = list.length;
    row.medianMs = median(list);
    row.accuracy =
      row.question.type === "frq"
        ? null
        : percentage(row.correct, row.responses);
    for (const c of row.choices)
      c.percent = percentage(c.count, row.responses) ?? 0;
    if (values.length) {
      row.averageScore = values.reduce((s, v) => s + v, 0) / values.length;
      row.averagePercent = percentage(row.averageScore, row.question.maximum);
      row.distribution = [...new Set(values)]
        .sort((a, b) => a - b)
        .map((score) => ({
          score,
          count: values.filter((v) => v === score).length,
          percent: percentage(
            values.filter((v) => v === score).length,
            values.length,
          )!,
        }));
    }
  }
  const graded = rows.filter((r) => r.question.type !== "frq");
  const correct = graded.reduce((n, r) => n + r.correct, 0);
  const responses = graded.reduce((n, r) => n + r.responses, 0);
  return { rows, correct, responses, accuracy: percentage(correct, responses) };
}

/** Inclusive calendar dates in a named timezone, converted to UTC half-open bounds. */
export function dateBounds(
  from: string,
  to: string,
  zone: string,
): { start: number; end: number } {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const day = (ms: number) => {
    const p = format.formatToParts(new Date(ms));
    return ["year", "month", "day"]
      .map((k) => p.find((x) => x.type === k)!.value)
      .join("-");
  };
  const boundary = (value: string) => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
    )
      throw new Error("Invalid date");
    const center = Date.parse(`${value}T00:00:00Z`);
    let lo = center - 86400000 * 2;
    let hi = center + 86400000 * 2;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (day(mid) < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const start = from ? boundary(from) : 0;
  const next = to
    ? new Date(Date.parse(`${to}T00:00:00Z`) + 86400000)
        .toISOString()
        .slice(0, 10)
    : "";
  if (to) boundary(to);
  const end = next ? boundary(next) : Number.MAX_SAFE_INTEGER;
  if (start >= end) throw new Error("Start date must not follow end date");
  return { start, end };
}
