import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  canonical,
  mcqVersionContent,
  type AnalyticsSource,
} from "../src/lib/analytics/model.ts";
import type { QuestionFormat } from "../src/types/questions.ts";

/** Run against `node scripts/firebase-local.mjs dev` and the local demo emulators. */
void test(
  "analytics HTTP integration: attempts, versions, roles, article blocks, FRQ regrades and raw-record rules",
  { skip: !process.env.ANALYTICS_TEST_URL, timeout: 180000 },
  async () => {
    const origin = process.env.ANALYTICS_TEST_URL!;
    assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
    Object.assign(process.env, {
      NODE_ENV: "development",
      NEXT_PUBLIC_USE_FIREBASE_EMULATORS: "true",
    });
    const { getAdminDb, getAdminAuth } = await import(
      "../src/lib/firebase-admin.ts"
    );
    const { Timestamp } = await import("firebase-admin/firestore");
    const db = getAdminDb();
    const auth = getAdminAuth();
    const subject = "analytics-integration";
    const unitId = "analyticsunit";
    const input = (value: string) => ({ value, files: [] });
    const question: QuestionFormat = {
      analyticsId: "stable-question",
      type: "mcq",
      question: input("Which number is even?"),
      options: ["2", "3", "5", "7"].map((v, i) => ({
        id: String(i + 1),
        value: input(v),
      })),
      answers: ["1"],
      content: input("Choose one answer."),
      explanation: input("Two is even."),
      topic: "1.1",
    };
    await db.doc(`subjects/${subject}`).set({
      title: "Analytics Integration",
      units: [
        {
          id: unitId,
          title: "Analytics Unit",
          chapters: [
            { id: "article", title: "Article practice", isPublic: true },
          ],
          tests: [
            { id: "test", name: "Analytics Test", isPublic: true },
            { id: "test", name: "Previous test name", isPublic: true },
          ],
          // Old single-test fields may remain after migration. The pointed-to
          // placeholder is not a second question set.
          test: true,
          testId: "legacy-empty",
          frqs: [{ id: "frq", title: "Analytics FRQ", isPublic: true }],
        },
      ],
    });
    const tokens: Record<string, string> = {};
    for (const role of ["admin", "member", "grader", "user", "banned"]) {
      const uid = `analytics-${role}`;
      const email = `${uid}@example.test`;
      const password = "Local-analytics-123";
      try {
        await auth.getUser(uid);
      } catch {
        await auth.createUser({
          uid,
          email,
          password,
          displayName: `Analytics ${role}`,
        });
      }
      await db.doc(`users/${uid}`).set({
        uid,
        email,
        displayName: `Analytics ${role}`,
        access: role,
        createdWith: "email",
        mySubjects: [],
      });
      const signed = await fetch(
        "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
        },
      );
      const signedBody = (await signed.json()) as { idToken: string };
      tokens[role] = signedBody.idToken;
    }
    const request = async (path: string, role = "admin", body?: unknown) => {
      const result = await fetch(`${origin}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${tokens[role]}`,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60000),
      });
      const json = (await result.json()) as Record<string, unknown>;
      return { status: result.status, body: json };
    };
    const source: AnalyticsSource = {
      kind: "mcq",
      subject,
      unitId,
      id: "test",
    };
    const sourceDoc = `subjects/${subject}/units/${unitId}/tests/test`;
    await db.doc(sourceDoc).set({
      name: "Analytics Test",
      isPublic: true,
      questions: [question],
      time: 600,
    });
    await db.doc(`subjects/${subject}/units/${unitId}/tests/legacy-empty`).set({
      isPublic: true,
      questions: [],
    });
    const hash = (value: unknown) =>
      createHash("sha256").update(canonical(value)).digest("hex");
    const version = hash(mcqVersionContent(question));
    assert.equal(
      (await request("/api/analytics/sources", "user", source)).status,
      200,
    );
    const make = (id: string, choices: string[], s = source, block = "") => ({
      attemptId: id,
      source: s,
      responses: [
        {
          questionId: `${block}${question.analyticsId!}`,
          version,
          choices,
          activeMs: 24000,
        },
      ],
    });
    const key = hash([source.kind, source.subject, source.unitId, source.id]);
    // Keep this test rerunnable without mutating any unrelated emulator data.
    for (const d of (
      await db.collection(`analyticsSources/${key}/attempts`).get()
    ).docs)
      await d.ref.delete();
    const first = make("integration-attempt-first", ["2"]);
    assert.equal(
      (await request("/api/analytics/attempts", "user", first)).status,
      200,
    );
    assert.equal(
      (await request("/api/analytics/attempts", "user", first)).status,
      200,
    );
    assert.equal(
      (
        await request(
          "/api/analytics/attempts",
          "user",
          make("integration-attempt-retake", ["1"]),
        )
      ).status,
      200,
    );
    const stats = async (
      s: AnalyticsSource,
      extra: Record<string, string> = {},
    ) =>
      request(
        `/api/admin/analytics?${new URLSearchParams({ source: JSON.stringify(s), zone: "America/Chicago", ...extra }).toString()}`,
      );
    const initialSummary = (await stats(source)).body;
    assert.equal(initialSummary.label, "Analytics Test");
    assert.equal((initialSummary.rows as unknown[]).length, 1);
    const sourceCatalog = await request("/api/admin/analytics");
    const mcqEntries = (
      sourceCatalog.body.sources as {
        source: AnalyticsSource;
        label: string;
      }[]
    ).filter(
      (entry) =>
        entry.source.kind === "mcq" && entry.source.subject === subject,
    );
    assert.deepEqual(
      mcqEntries.map((entry) => entry.source.id),
      ["test"],
    );
    assert.equal(
      mcqEntries[0]!.label,
      `${subject} · Analytics Unit · Analytics Test`,
    );
    assert.equal(initialSummary.accuracy, 0);
    assert.doesNotMatch(
      JSON.stringify(initialSummary),
      /"(?:uid|studentId|displayName|username|email)":/,
    );
    assert.equal((await stats(source, { mode: "all" })).body.accuracy, 50);
    assert.equal(
      (await db.collection(`analyticsSources/${key}/attempts`).get()).size,
      2,
    );
    for (const role of ["admin", "member", "grader"])
      assert.equal((await request("/api/admin/analytics", role)).status, 200);
    for (const role of ["user", "banned"])
      assert.equal((await request("/api/admin/analytics", role)).status, 403);
    assert.equal((await fetch(`${origin}/api/admin/analytics`)).status, 401);
    assert.equal(
      (
        await request(
          "/api/analytics/attempts",
          "banned",
          make("integration-banned-attempt", ["1"]),
        )
      ).status,
      403,
    );
    // Prepared old content remains a valid submission even after publication changes.
    await db.doc(sourceDoc).update({
      questions: [
        {
          ...question,
          question: input("Updated: choose an odd number"),
          answers: ["2"],
        },
      ],
    });
    assert.equal(
      (
        await request(
          "/api/analytics/attempts",
          "user",
          make("integration-old-version", ["1"]),
        )
      ).status,
      200,
    );
    assert.equal((await stats(source)).body.responses, 0);
    assert.equal(
      (await stats(source, { version, mode: "all" })).body.responses,
      3,
    );
    // Article block submission is separate from previews and anonymous usage.
    const article: AnalyticsSource = {
      kind: "article",
      subject,
      unitId,
      id: "article",
    };
    await db.doc(`subjects/${subject}/units/${unitId}/chapters/article`).set({
      title: "Article practice",
      isPublic: true,
      data: {
        time: Date.now(),
        blocks: [
          {
            id: "block",
            type: "questionsAddCard",
            data: { instanceId: "practice", questions: [question] },
          },
        ],
        version: "2.30.2",
      },
    });
    assert.equal(
      (await request("/api/analytics/sources", "user", article)).status,
      200,
    );
    assert.equal(
      (
        await request(
          "/api/analytics/attempts",
          "user",
          make("integration-article-first", ["1"], article, "practice:"),
        )
      ).status,
      200,
    );
    assert.equal((await stats(article)).body.accuracy, 100);
    await db
      .doc(`subjects/${subject}/units/${unitId}/chapters/private`)
      .set({ isPublic: false, data: {} });
    assert.notEqual(
      (
        await request("/api/analytics/sources", "user", {
          ...article,
          id: "private",
        })
      ).status,
      200,
    );
    // FRQ snapshots use the actual template normalizer used by the app.
    const frq: AnalyticsSource = { kind: "frq", subject, unitId, id: "frq" };
    await db.doc(`subjects/${subject}/units/${unitId}/frqs/frq`).set({
      title: "Analytics FRQ",
      subject,
      unitId,
      directions: "Show your reasoning",
      isPublic: true,
      questions: [
        {
          id: "frq-question",
          stimulus: "Explain why two is even.",
          parts: [
            {
              id: "part",
              title: "Part A",
              prompt: "Explain",
              status: "public",
              answerType: "text",
              criteria: [
                {
                  id: "criterion",
                  description: "Correct reasoning",
                  points: 2,
                },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(
      (await request("/api/analytics/sources", "user", frq)).status,
      200,
    );
    const frqKey = hash([frq.kind, frq.subject, frq.unitId, frq.id]);
    const versions = await db
      .collection(`analyticsSources/${frqKey}/versions`)
      .get();
    const frqQuestion = versions.docs
      .find((d) => d.data().id === "frq-question")!
      .data() as { id: string; version: string };
    const submissionId = "analytics-frq-submission";
    const submission = {
      studentId: "analytics-user",
      templateId: frq.id,
      subject,
      unitId,
      responses: { part: "An even number is divisible by two." },
      submittedAt: Timestamp.now(),
    };
    await db.doc(`ungraded-frqs/${submissionId}`).set(submission);
    const frqBody = {
      attemptId: submissionId,
      submissionId,
      source: frq,
      responses: [
        {
          questionId: frqQuestion.id,
          version: frqQuestion.version,
          choices: [],
          activeMs: 35000,
        },
      ],
    };
    assert.equal(
      (await request("/api/analytics/attempts", "user", frqBody)).status,
      200,
    );
    const row = async (grading = "official") =>
      (
        (await stats(frq, { grading })).body.rows as {
          responses: number;
          averageScore: number | null;
        }[]
      )[0]!;
    assert.equal((await row()).responses, 0);
    const grade = (points: number) => ({
      ...submission,
      score: `${points}/2`,
      grades: [
        {
          questionId: "part",
          criteria: [{ criterionId: "criterion", points }],
          feedback: "Reasoning",
        },
      ],
      feedback: "Good",
      graderId: "analytics-grader",
      sourceSubmissionId: submissionId,
      gradedAt: Timestamp.now(),
    });
    await db.doc(`graded-frqs/${submissionId}`).set(grade(2));
    await db.doc(`ungraded-frqs/${submissionId}`).delete();
    assert.equal((await row()).averageScore, 2);
    assert.equal((await row("self")).responses, 0);
    await db
      .doc(`graded-frqs/${submissionId}`)
      .update({ grades: grade(0).grades, score: "0/2" });
    assert.equal((await row()).averageScore, 0);
    // A changed live rubric cannot change the submitted snapshot.
    await db
      .doc(`subjects/${subject}/units/${unitId}/frqs/frq`)
      .update({ directions: "A revised prompt" });
    const frozen = await request(
      `/api/analytics/attempts?${new URLSearchParams({ source: JSON.stringify(frq), submissionId }).toString()}`,
      "user",
    );
    assert.equal(
      (frozen.body.template as { directions: string }).directions,
      "Show your reasoning",
    );
    const sourceVersions = await stats(frq, {
      version: String(frqQuestion.version),
    });
    assert.equal(
      (sourceVersions.body.rows as { averageScore: number }[])[0]!.averageScore,
      0,
    );
    await db.doc(`graded-frqs/${submissionId}`).delete();
    assert.equal((await row()).responses, 0);
    // None of the staff roles gain direct access to the new raw student records.
    const rawPath = `http://127.0.0.1:8080/v1/projects/demo-aproject/databases/(default)/documents/analyticsSources/${key}/attempts`;
    for (const role of ["user", "member", "grader", "admin"])
      assert.equal(
        (
          await fetch(rawPath, {
            headers: { Authorization: `Bearer ${tokens[role]}` },
          })
        ).status,
        403,
      );
  },
);
