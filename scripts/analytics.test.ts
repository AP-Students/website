import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import {
  canViewAnalytics,
  canonical,
  dateBounds,
  mcqResponse,
  mcqSnapshot,
  mcqVersionContent,
  median,
  numericalQuestions,
  questionScore,
  summarize,
  withQuestionIds,
  type AnalyticsAttempt,
  type Grade,
  type QuestionSnapshot,
} from "../src/lib/analytics/model.ts";
import type { QuestionFormat } from "../src/types/questions.ts";

const input = (value: string) => ({ value, files: [] });
const definition = (id = "q1", answer = "1"): QuestionFormat => ({
  analyticsId: id,
  question: input("Pick the right option"),
  content: input("Stimulus"),
  explanation: input("Explanation"),
  type: "mcq",
  options: ["a", "b", "c", "d"].map((id) => ({ id, value: input(id) })),
  answers: [answer],
  topic: "1.1",
});
const q = mcqSnapshot(definition(), "q1", "v1", "Question 1");
const attempt = (
  id: string,
  uid: string,
  at: number,
  correct: boolean,
  time: number | null = 1000,
  choices = [correct ? "a" : "b"],
  question = q,
): AnalyticsAttempt => ({
  id,
  uid,
  submittedAt: at,
  responses: [
    {
      questionId: question.id,
      version: question.version,
      correct,
      choices,
      activeMs: time,
    },
  ],
});
const filter = { mode: "all" as const, start: 0, end: 10000 };

void test("question rows and navigation use numerical order, including 2 before 10", () => {
  const rows = [10, 2, 1, 15].map((n) => ({
    question: { ...q, label: `Question ${n}` },
  }));
  assert.deepEqual(
    numericalQuestions(rows).map((r) => r.question.label),
    ["Question 1", "Question 2", "Question 10", "Question 15"],
  );
  const blocks = [
    { question: { ...q, label: "Block 2 · Question 1", order: 3 } },
    { question: { ...q, label: "Block 1 · Question 2", order: 2 } },
  ];
  assert.equal(numericalQuestions(blocks)[0]!.question.order, 2);
});

void test("first attempts are selected before date filtering, with deterministic ties", () => {
  const records = [
    attempt("b", "s1", 10, false),
    attempt("a", "s2", 10, false),
    attempt("c", "s1", 30, true),
  ];
  assert.equal(
    summarize([q], records, { mode: "first", start: 20, end: 40 }).responses,
    0,
  );
  assert.equal(
    summarize([q], records, { mode: "all", start: 20, end: 40 }).accuracy,
    100,
  );
  const first = summarize([q], records, { ...filter, mode: "first" });
  assert.equal(first.responses, 2);
  assert.equal(first.accuracy, 0);
});
void test("set accuracy weights response counts rather than question percentages", () => {
  const q2 = { ...q, id: "q2" };
  const rows = [
    attempt("a", "1", 1, true),
    ...Array.from({ length: 9 }, (_, i) =>
      attempt(`b${i}`, String(i), 2, false, null, ["b"], q2),
    ),
  ];
  assert.equal(summarize([q, q2], rows, filter).accuracy, 10);
});
void test("unanswered responses remain incorrect and have their own distribution bucket", () => {
  const result = summarize(
    [q],
    [attempt("1", "s", 1, true), attempt("2", "s", 2, false, null, [])],
    filter,
  ).rows[0]!;
  assert.equal(result.unanswered, 1);
  assert.equal(result.incorrect, 1);
  assert.equal(result.accuracy, 50);
  assert.equal(result.choices[0]!.percent, 50);
  assert.equal(result.students, 1);
});
void test("empty question and missing timing never become 0% or zero seconds", () => {
  const row = summarize([q], [], filter).rows[0]!;
  assert.equal(row.accuracy, null);
  assert.equal(row.medianMs, null);
  assert.equal(row.responses, 0);
  const missing = summarize([q], [attempt("a", "s", 1, true, null)], filter)
    .rows[0]!;
  assert.equal(missing.timed, 0);
  assert.equal(missing.medianMs, null);
});
void test("median supports odd/even samples, real zero durations, and leaves input unchanged", () => {
  const values = [30, 0, 10, 20];
  assert.equal(median(values), 15);
  assert.deepEqual(values, [30, 0, 10, 20]);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), null);
});
void test("question versions have independent first attempts", () => {
  const revised = { ...q, version: "v2" };
  const data = summarize(
    [q, revised],
    [
      attempt("a", "s", 1, false),
      attempt("b", "s", 2, true, 100, ["a"], revised),
    ],
    { ...filter, mode: "first" },
  );
  assert.deepEqual(
    data.rows.map((r) => r.responses),
    [1, 1],
  );
});
void test("stable identities survive reordering and later edits, and duplicates get distinct IDs", () => {
  const a = { ...definition(), analyticsId: undefined };
  const b = {
    ...definition(),
    analyticsId: undefined,
    question: input("Other prompt"),
  };
  const seeded = withQuestionIds([a, b]);
  const reordered = withQuestionIds([b, a]);
  assert.equal(seeded[0]!.analyticsId, reordered[1]!.analyticsId);
  assert.equal(
    withQuestionIds([{ ...seeded[0]!, question: input("Edited") }])[0]!
      .analyticsId,
    seeded[0]!.analyticsId,
  );
  assert.equal(
    new Set(withQuestionIds([a, a]).map((q) => q.analyticsId)).size,
    2,
  );
});
void test("meaningful prompt, image, choice and key changes alter version content, explanations do not", () => {
  const original = definition();
  const signature = canonical(mcqVersionContent(original));
  assert.equal(
    canonical(
      mcqVersionContent({ ...original, explanation: input("Fixed typo") }),
    ),
    signature,
  );
  assert.notEqual(
    canonical(
      mcqVersionContent({
        ...original,
        question: {
          value: original.question.value,
          files: [
            {
              key: "graph",
              name: "Graph",
              url: "https://example.test/graph.png",
            },
          ],
        },
      }),
    ),
    signature,
  );
  assert.notEqual(
    canonical(mcqVersionContent(definition("q1", "2"))),
    signature,
  );
});
void test("server grading rejects invented choices, duplicate choices and multiple single-choice answers", () => {
  assert.equal(mcqResponse(definition(), q, ["a"], 0).correct, true);
  for (const choices of [["made-up"], ["a", "a"], ["a", "b"]])
    assert.throws(() => mcqResponse(definition(), q, choices, null));
});
void test("multi-answer selection rates can sum above 100%", () => {
  const multi = { ...q, type: "multi-answer" };
  const records = [attempt("a", "s", 1, true, 100, ["a", "b"], multi)];
  assert.equal(
    summarize([multi], records, filter).rows[0]!.choices.reduce(
      (n, c) => n + c.percent,
      0,
    ),
    200,
  );
});
const frq: QuestionSnapshot = {
  ...q,
  type: "frq",
  maximum: 3,
  options: [],
  rubric: [
    {
      partId: "part-a",
      criteria: [
        { id: "c1", points: 1 },
        { id: "c2", points: 2 },
      ],
    },
  ],
};
const grade = (a: number, b: number): Grade => ({
  grades: [
    {
      questionId: "part-a",
      criteria: [
        { criterionId: "c1", points: a },
        { criterionId: "c2", points: b },
      ],
    },
  ],
});
const frqAttempt = (id: string, student = "s", time = 1000) => ({
  ...attempt(id, student, 10, false, time, [], frq),
  submissionId: id,
});
void test("FRQ grades use snapshot maxima, reject invalid/missing detail, and retain zero scores", () => {
  assert.equal(questionScore(frq, grade(0, 0)), 0);
  assert.equal(questionScore(frq, grade(1, 2)), 3);
  assert.equal(questionScore(frq, grade(1, 3)), null);
  assert.equal(questionScore(frq, { score: "3/3" }), null);
  const rows = summarize(
    [frq],
    [frqAttempt("a"), frqAttempt("b", "other"), frqAttempt("c", "third")],
    { ...filter, grades: { a: grade(0, 0), b: grade(1, 2) } },
  ).rows[0]!;
  assert.equal(rows.responses, 2);
  assert.equal(rows.averageScore, 1.5);
  assert.equal(rows.averagePercent, 50);
  assert.equal(rows.distribution.length, 2);
  assert.equal(rows.timed, 2);
});
void test("FRQ regrade/deletion and grading-source selection change results without double counting", () => {
  const records = [frqAttempt("a")];
  assert.equal(
    summarize([frq], records, { ...filter, grades: { a: grade(1, 2) } })
      .rows[0]!.averageScore,
    3,
  );
  assert.equal(
    summarize([frq], records, { ...filter, grades: { a: grade(0, 0) } })
      .rows[0]!.averageScore,
    0,
  );
  assert.equal(
    summarize([frq], records, { ...filter, grades: {} }).rows[0]!.responses,
    0,
  );
});
void test("a later graded FRQ does not replace an ungraded first attempt", () => {
  const records = [frqAttempt("a"), { ...frqAttempt("b"), submittedAt: 20 }];
  assert.equal(
    summarize([frq], records, {
      ...filter,
      mode: "first",
      grades: { b: grade(1, 2) },
    }).rows[0]!.responses,
    0,
  );
});
void test("local date bounds handle 23/25-hour days and inclusive end dates", () => {
  const spring = dateBounds("2026-03-08", "2026-03-08", "America/Chicago");
  assert.equal(spring.end - spring.start, 23 * 3600000);
  assert.equal(
    new Date(spring.start).toISOString(),
    "2026-03-08T06:00:00.000Z",
  );
  const fall = dateBounds("2026-11-01", "2026-11-01", "America/Chicago");
  assert.equal(fall.end - fall.start, 25 * 3600000);
  assert.throws(() => dateBounds("2026-02-30", "", "UTC"));
  assert.throws(() => dateBounds("2026-12-02", "2026-12-01", "UTC"));
  assert.throws(() => dateBounds("", "", "bad-zone"));
});
void test("only the explicit staff allowlist can view analytics", () => {
  for (const role of ["admin", "member", "grader"])
    assert.equal(canViewAnalytics(role), true);
  for (const role of ["user", "banned", "owner", null, undefined, ""])
    assert.equal(canViewAnalytics(role), false);
});

function routeModule(
  file: string,
  dependencies: Record<string, unknown>,
  globals: Record<string, unknown> = {},
) {
  const output = ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const exports: Record<string, (request: Request) => Promise<Response>> = {};
  runInNewContext(
    output,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
      },
      console,
      URL,
      Request,
      Response,
      Date,
      Set,
      Map,
      ...globals,
    },
    { timeout: 5000 },
  );
  return exports;
}
void test("analytics requests wait for Firebase session restoration on a page reload", async () => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const auth = {
    currentUser: null as {
      uid: string;
      getIdToken: () => Promise<string>;
    } | null,
    authStateReady: () => ready,
  };
  let calls = 0;
  const client = routeModule(
    "../src/lib/analytics/client.ts",
    { "@/lib/firebase": { auth }, "./model": {}, "../frq/template": {} },
    {
      AbortSignal,
      fetch: async (
        _path: string,
        options: { headers: Record<string, string> },
      ) => {
        calls++;
        assert.equal(options.headers.Authorization, "Bearer restored-token");
        return new Response(JSON.stringify({ ok: true }));
      },
    },
  ) as unknown as {
    authenticatedFetch: (path: string) => Promise<{ ok: boolean }>;
  };
  const pending = client.authenticatedFetch("/api/admin/analytics");
  assert.equal(calls, 0);
  auth.currentUser = {
    uid: "restored-user",
    getIdToken: async () => "restored-token",
  };
  release();
  assert.equal((await pending).ok, true);
  assert.equal(calls, 1);
});
const next = {
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(body), {
        ...init,
        headers: { "Content-Type": "application/json" },
      }),
  },
};
async function catalogForUnits(units: unknown[]) {
  const docs = [{ id: "biology", data: () => ({ units }) }];
  const query = {
    orderBy: () => query,
    limit: () => query,
    get: async () => ({ docs, size: docs.length }),
  };
  const server = routeModule("../src/lib/analytics/server.ts", {
    "node:crypto": { createHash },
    "firebase-admin/firestore": { FieldPath: { documentId: () => "id" } },
    "../firebase-admin": { getAdminDb: () => ({ collection: () => query }) },
    "../frq/template": {},
    "./model": { canonical },
  }) as unknown as {
    catalog: () => Promise<
      {
        key: string;
        source: { kind: string; unitId: string; id: string };
        label: string;
      }[]
    >;
  };
  return server.catalog();
}
void test("analytics catalog prefers modern MCQ metadata over stale legacy test references", async () => {
  const sources = await catalogForUnits([
    {
      id: "modern",
      title: "Modern",
      tests: [{ id: "current", name: "Current set" }],
      test: true,
      testId: "legacy-copy",
    },
    { id: "removed", tests: [], test: true, testId: "deleted-test" },
    { id: "legacy", test: true, testId: "single-test" },
  ]);
  assert.deepEqual(
    Array.from(sources, (s) => `${s.source.unitId}/${s.source.id}`),
    ["modern/current", "legacy/single-test"],
  );
});
void test("catalog lists each source once while keeping distinct sets and units separate", async () => {
  const sources = await catalogForUnits([
    {
      id: "unit-a",
      title: "Unit A",
      tests: [
        { id: "test-a", name: "Current name" },
        { id: "test-a", name: "Previous name" },
        { id: "test-b", name: "Current name" },
      ],
    },
    {
      id: "unit-a",
      title: "Old Unit A",
      tests: [{ id: "test-a", name: "Old name" }],
    },
    {
      id: "unit-b",
      title: "Unit B",
      tests: [{ id: "test-a", name: "Current name" }],
    },
  ]);
  assert.equal(sources.length, 3);
  assert.equal(new Set(sources.map((s) => s.key)).size, 3);
  assert.equal(sources[0]!.label, "biology · Unit A · Current name");
});
void test("recorded analytics sources are deduplicated by source identity rather than document ID or title", async () => {
  const source = {
    kind: "mcq",
    subject: "biology",
    unitId: "unit",
    id: "current",
  };
  const sourceKey = (s: typeof source) =>
    createHash("sha256")
      .update(canonical([s.kind, s.subject, s.unitId, s.id]))
      .digest("hex");
  const current = {
    key: sourceKey(source),
    source,
    label: "Current name",
    published: true,
  };
  const recorded = [
    { id: "old-storage-id", data: () => ({ source, label: "Old name" }) },
    {
      id: "another-storage-id",
      data: () => ({ source, label: "Another name" }),
    },
    {
      id: "archived",
      data: () => ({
        source: { ...source, id: "separate-test" },
        label: "Current name",
      }),
    },
    {
      id: "other-subject",
      data: () => ({
        source: { ...source, subject: "chemistry" },
        label: "Current name",
      }),
    },
  ];
  const route = routeModule("../src/app/api/admin/analytics/route.ts", {
    "next/server": next,
    "firebase-admin/firestore": { Timestamp: class {} },
    "@/lib/server/activityRequest": {
      requireUser: async () => ({ uid: "staff" }),
    },
    "@/lib/firebase-admin": {
      getAdminDb: () => ({
        doc: (path: string) => ({
          get: async () => ({
            data: () => (path.startsWith("users/") ? { access: "admin" } : {}),
          }),
        }),
        collection: () => ({}),
      }),
    },
    "@/lib/analytics/model": { canViewAnalytics },
    "@/lib/analytics/server": {
      catalog: async () => [current],
      readAll: async () => recorded,
      parseSource: (value: unknown) => value,
      sourceKey,
    },
  });
  const response = await route.GET!(new Request("http://localhost"));
  assert.equal(response.status, 200);
  const result = (await response.json()) as { sources: (typeof current)[] };
  assert.equal(result.sources.length, 3);
  assert.equal(result.sources[0]!.label, "Current name");
  assert.equal(result.sources[0]!.published, true);
  assert.equal(new Set(result.sources.map((s) => sourceKey(s.source))).size, 3);
  assert.ok(result.sources.every((s) => s.key === sourceKey(s.source)));
});
void test("FRQ grading and feedback still load their template when analytics is unavailable", async () => {
  for (const page of ["frq-grading", "frq-feedback"]) {
    let templateReads = 0;
    let normalized = 0;
    const submission = {
      subject: "biology",
      unitId: "unit",
      templateId: "frq",
      studentId: "student",
    };
    const dependencies: Record<string, unknown> = {
      "react/jsx-runtime": { jsx: () => null, jsxs: () => null },
      react: {
        useState: () => [null, () => {}],
        useEffect: (effect: () => void) => effect(),
      },
      "firebase/firestore": {
        getDoc: async (ref: string) => {
          if (ref === "template") templateReads++;
          return {
            id: "submission",
            exists: () => true,
            data: () =>
              ref === "template" ? { title: "Existing template" } : submission,
          };
        },
      },
      "@/lib/firestore/frqRefs": {
        getUngradedFrqDocRef: () => "submission",
        getGradedFrqDocRef: () => "submission",
        getSelfGradedFrqDocRef: () => "submission",
        getFrqTemplateDocRef: () => "template",
      },
      "@/lib/analytics/client": {
        submittedFrqTemplate: async () => {
          throw new Error("Analytics unavailable");
        },
      },
      "@/lib/frq/template": {
        normalizeFrqTemplate: () => {
          normalized++;
          return {};
        },
      },
      "@/components/hooks/UserContext": {
        useUser: () => ({
          user: { uid: "student", access: "user" },
          loading: false,
        }),
      },
      "@/components/client/pathname": {
        default: () => "/frq-feedback/submission",
      },
      "next/navigation": { useParams: () => ({ id: "submission" }) },
      "@/components/frq/gradingRenderer": {},
      "@/components/frq/feedbackRenderer": {},
      "@/lib/frq/feedbackDocument": { buildFeedbackDocument: () => ({}) },
    };
    dependencies["@/lib/frq/loadSubmissionTemplate"] = routeModule(
      "../src/lib/frq/loadSubmissionTemplate.ts",
      {
        ...dependencies,
        "./template": dependencies["@/lib/frq/template"],
      },
      { console: { error() {}, warn() {} } },
    );
    const module = routeModule(
      `../src/app/${page}/[id]/page.tsx`,
      dependencies,
    );
    (module.default as unknown as () => unknown)();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(
      templateReads,
      1,
      `${page}: analytics must not block the live template`,
    );
    assert.equal(normalized, 1);
  }
});

function analyticsClientHarness(
  fetcher: (body: { attemptId: string }) => Promise<Response>,
) {
  const stored = new Map<string, string>();
  const auth = {
    currentUser: { uid: "student", getIdToken: async () => "token" },
    authStateReady: async () => {},
  };
  const client = routeModule(
    "../src/lib/analytics/client.ts",
    {
      "@/lib/firebase": { auth },
      "./model": { canonical },
      "../frq/template": { getStudentFacingQuestions: () => [] },
    },
    {
      AbortSignal,
      console: { error() {}, warn() {} },
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      },
      fetch: (_: string, init: { body: string }) =>
        fetcher(JSON.parse(init.body)),
    },
  ) as unknown as {
    flushAnalytics: () => Promise<void>;
    recordQuestionAttempt: (input: unknown) => Promise<void>;
    submittedFrqTemplate: (source: unknown, id: string) => Promise<unknown>;
  };
  const key = "fivehive-analytics-pending:student";
  const append = (attemptId: string) => {
    const rows = JSON.parse(stored.get(key) ?? "[]") as unknown[];
    rows.push({ uid: "student", body: { attemptId } });
    stored.set(key, JSON.stringify(rows));
  };
  return { client, append, stored, key };
}
void test("a concurrent analytics flush waits for and sends attempts queued during delivery", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  const h = analyticsClientHarness(async (body) => {
    sent.push(body.attemptId);
    if (body.attemptId === "old") await blocked;
    return new Response("{}");
  });
  h.append("old");
  const first = h.client.flushAnalytics();
  await new Promise<void>((resolve) => setImmediate(resolve));
  h.append("new");
  let finished = false;
  const second = h.client.flushAnalytics().then(() => {
    finished = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(
    finished,
    false,
    "concurrent callers must await the actual delivery",
  );
  release();
  await Promise.all([first, second]);
  assert.deepEqual(sent, ["old", "new"]);
  assert.equal(h.stored.get(h.key), "[]");
});
void test("one failed outbox item does not block newer responses and remains retryable", async () => {
  const sent: string[] = [];
  const h = analyticsClientHarness(async (body) => {
    sent.push(body.attemptId);
    return new Response(JSON.stringify({ error: "Unavailable" }), {
      status: body.attemptId === "old" ? 503 : 200,
    });
  });
  h.append("old");
  h.append("new");
  await h.client.flushAnalytics();
  assert.deepEqual(sent, ["old", "new"]);
  assert.equal(JSON.parse(h.stored.get(h.key)!)[0].body.attemptId, "old");
  assert.equal(JSON.parse(h.stored.get(h.key)!).length, 1);
});
void test("the submitted local rubric is available for self-grading while delivery is blocked", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const h = analyticsClientHarness(async () => {
    await blocked;
    return new Response("{}");
  });
  const source = { kind: "frq", subject: "biology", unitId: "unit", id: "frq" };
  const template = { title: "Frozen rubric", questions: [] };
  const delivery = h.client.recordQuestionAttempt({
    source,
    template,
    times: {},
    submissionId: "submission",
    attemptId: "submission",
  });
  assert.equal(
    await h.client.submittedFrqTemplate(source, "submission"),
    template,
  );
  release();
  await delivery;
});
void test("temporary authentication failures keep queued responses for retry", async () => {
  for (const status of [401, 403, 429]) {
    const h = analyticsClientHarness(
      async () => new Response("Not JSON", { status }),
    );
    h.append("pending");
    await h.client.flushAnalytics();
    assert.equal(JSON.parse(h.stored.get(h.key)!).length, 1, String(status));
  }
});
void test("analytics GET enforces roles on the actual route before querying student records", async () => {
  for (const role of [
    "user",
    "banned",
    "unexpected",
    "admin",
    "member",
    "grader",
  ]) {
    let reads = 0;
    const route = routeModule("../src/app/api/admin/analytics/route.ts", {
      "next/server": next,
      "firebase-admin/firestore": { Timestamp: class {} },
      "@/lib/server/activityRequest": {
        requireUser: async () => ({ uid: "staff" }),
      },
      "@/lib/firebase-admin": {
        getAdminDb: () => ({
          doc: (path: string) => ({
            get: async () => ({
              data: () => (path.startsWith("users/") ? { access: role } : {}),
            }),
          }),
          collection: () => {
            reads++;
            return {};
          },
        }),
      },
      "@/lib/analytics/model": { canViewAnalytics },
      "@/lib/analytics/server": {
        catalog: async () => [],
        readAll: async () => [],
      },
    });
    const response = await route.GET!(
      new Request("http://localhost/api/admin/analytics"),
    );
    assert.equal(response.status, canViewAnalytics(role) ? 200 : 403);
    assert.equal(reads, canViewAnalytics(role) ? 1 : 0);
  }
});
void test("anonymous route requests return the auth failure without touching the database", async () => {
  const route = routeModule("../src/app/api/admin/analytics/route.ts", {
    "next/server": next,
    "firebase-admin/firestore": { Timestamp: class {} },
    "@/lib/server/activityRequest": {
      requireUser: async () => ({
        error: new Response("Sign in", { status: 401 }),
      }),
    },
    "@/lib/firebase-admin": {
      getAdminDb: () => assert.fail("unauthorized database read"),
    },
    "@/lib/analytics/model": {},
    "@/lib/analytics/server": {},
  });
  assert.equal((await route.GET!(new Request("http://localhost"))).status, 401);
});
void test("admin analytics distinguishes invalid filters from server failures", async () => {
  const route = routeModule(
    "../src/app/api/admin/analytics/route.ts",
    {
      "next/server": next,
      "firebase-admin/firestore": { Timestamp: class {} },
      "@/lib/server/activityRequest": {
        requireUser: async () => ({ uid: "staff" }),
      },
      "@/lib/firebase-admin": {
        getAdminDb: () => ({
          doc: (path: string) => ({
            get: async () => ({
              data: () =>
                path.startsWith("users/") ? { access: "admin" } : {},
            }),
          }),
        }),
      },
      "@/lib/analytics/model": { canViewAnalytics, dateBounds },
      "@/lib/analytics/server": {
        parseSource: () => ({ kind: "mcq" }),
        catalog: async () => {
          throw new Error("Database update unavailable");
        },
      },
    },
    { console: { error() {} } },
  );
  assert.equal((await route.GET!(new Request("http://localhost"))).status, 503);
  assert.equal(
    (await route.GET!(new Request("http://localhost?source={}&mode=invalid")))
      .status,
    400,
  );
});
void test("attempt route derives correctness, deduplicates retries and rejects invalid/incomplete choices", async () => {
  const stored = new Map<string, Record<string, unknown>>();
  const digest = (v: unknown) =>
    createHash("sha256").update(canonical(v)).digest("hex");
  const ref = (
    path: string,
  ): {
    path: string;
    get: () => Promise<unknown>;
    collection: (name: string) => { doc: (id: string) => unknown };
  } => ({
    path,
    get: async () => ({
      exists: stored.has(path),
      data: () =>
        path.startsWith("users/") ? { access: "user" } : stored.get(path),
    }),
    collection: (name: string) => ({
      doc: (id: string) => ref(`${path}/${name}/${id}`),
    }),
  });
  const route = routeModule("../src/app/api/analytics/attempts/route.ts", {
    "next/server": next,
    "firebase-admin/firestore": {
      Timestamp: { now: () => ({ toMillis: () => 1234 }) },
    },
    "@/lib/server/activityRequest": { requireUser: async () => ({ uid: "s" }) },
    "@/lib/firebase-admin": {
      getAdminDb: () => ({
        doc: ref,
        runTransaction: async (work: (tx: unknown) => unknown) =>
          work({
            get: (r: ReturnType<typeof ref>) => r.get(),
            set: (r: ReturnType<typeof ref>, data: Record<string, unknown>) =>
              stored.set(r.path, data),
            create: (
              r: ReturnType<typeof ref>,
              data: Record<string, unknown>,
            ) => stored.set(r.path, data),
          }),
      }),
    },
    "@/lib/analytics/model": { canViewAnalytics },
    "@/lib/analytics/server": {
      digest,
      sourceKey: () => "source",
      persistVersions: async () => undefined,
      parseSource: () => ({ kind: "mcq" }),
      loadSource: async () => ({
        label: "Test",
        questions: [q],
        template: null,
      }),
    },
  });
  const request = (id: string, responses: unknown) =>
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify({ attemptId: id, source: {}, responses }),
    });
  const responses = [
    { questionId: "q1", version: "v1", choices: ["a"], activeMs: 0 },
  ];
  assert.equal(
    (await route.POST!(request("attempt-123456", responses))).status,
    200,
  );
  const attempts = [...stored].filter(([path]) => path.includes("/attempts/"));
  assert.equal(attempts.length, 1);
  assert.equal(
    (attempts[0]![1].responses as { correct: boolean }[])[0]!.correct,
    true,
  );
  assert.equal(
    (await route.POST!(request("attempt-123456", responses))).status,
    200,
  );
  assert.equal(
    [...stored.keys()].filter((p) => p.includes("/attempts/")).length,
    1,
  );
  assert.equal(
    (
      await route.POST!(
        request("attempt-234567", [{ ...responses[0], choices: ["invented"] }]),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await route.POST!(
        request("attempt-345678", [{ ...responses[0], activeMs: -1 }]),
      )
    ).status,
    400,
  );
});

void test("FRQ offline retries accept post-launch submissions older than an hour, but reject pre-launch and future dates", async () => {
  const now = Date.now();
  const start = now - 86400000;
  let submitted = now - 7200000;
  const source = { kind: "frq", subject: "biology", unitId: "unit", id: "frq" };
  const ref = (path: string) => ({
    path,
    get: async () => {
      const data =
        path === "ungraded-frqs/submission-123"
          ? {
              studentId: "s",
              subject: source.subject,
              unitId: source.unitId,
              templateId: source.id,
              submittedAt: { toMillis: () => submitted },
            }
          : path === "analyticsConfig/collection"
            ? { startedAt: { toMillis: () => start } }
            : path === "users/s"
              ? { access: "user" }
              : undefined;
      return { exists: !!data, data: () => data };
    },
  });
  const route = routeModule(
    "../src/app/api/analytics/attempts/route.ts",
    {
      "next/server": next,
      "firebase-admin/firestore": {
        Timestamp: { now: () => ({ toMillis: () => now }) },
      },
      "@/lib/server/activityRequest": {
        requireUser: async () => ({ uid: "s" }),
      },
      "@/lib/firebase-admin": {
        getAdminDb: () => ({
          doc: ref,
          runTransaction: async (work: (tx: unknown) => unknown) =>
            work({
              get: (r: ReturnType<typeof ref>) => r.get(),
              set() {},
              create() {},
            }),
        }),
      },
      "@/lib/analytics/model": { canViewAnalytics },
      "@/lib/analytics/server": {
        digest: () => "digest",
        sourceKey: () => "source",
        parseSource: () => source,
        persistVersions: async () => {},
        loadSource: async () => ({
          label: "FRQ",
          questions: [frq],
          template: {},
        }),
      },
    },
    { console: { error() {} } },
  );
  const request = () =>
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify({
        source,
        attemptId: "submission-123",
        submissionId: "submission-123",
        responses: [
          {
            questionId: frq.id,
            version: frq.version,
            choices: [],
            activeMs: 1000,
          },
        ],
      }),
    });
  assert.equal(
    (await route.POST!(request())).status,
    200,
    "an offline post-launch submission should remain collectable",
  );
  submitted = start - 1000;
  assert.equal((await route.POST!(request())).status, 400);
  submitted = now + 86400000;
  assert.equal((await route.POST!(request())).status, 400);
});
