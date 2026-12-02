import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { requireUser } from "@/lib/server/activityRequest";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  canViewAnalytics,
  type QuestionSnapshot,
  type ResponseRecord,
} from "@/lib/analytics/model";
import {
  digest,
  loadSource,
  parseSource,
  sourceKey,
  persistVersions,
} from "@/lib/analytics/server";
import type { FRQTemplate } from "@/types/frq";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const user = await requireUser(request);
  if ("error" in user) return user.error;
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 1_000_000)
      return NextResponse.json({ error: "Attempt too large" }, { status: 413 });
    const text = await request.text();
    if (text.length > 1_000_000)
      return NextResponse.json({ error: "Attempt too large" }, { status: 413 });
    const body = JSON.parse(text) as {
      attemptId: string;
      source: unknown;
      responses: {
        questionId: string;
        version: string;
        choices: string[];
        activeMs: number | null;
      }[];
      submissionId?: string;
    };
    if (
      !/^[a-zA-Z0-9_-]{10,100}$/.test(body.attemptId) ||
      !Array.isArray(body.responses) ||
      body.responses.length === 0 ||
      body.responses.length > 500
    )
      throw new Error("Invalid attempt");
    const db = getAdminDb();
    const role: unknown = (await db.doc(`users/${user.uid}`).get()).data()
      ?.access;
    if (role === "banned")
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    const source = parseSource(body.source);
    if (source.kind === "frq" && body.attemptId !== body.submissionId)
      throw new Error("Invalid FRQ attempt identity");
    const key = sourceKey(source);
    const ref = db.doc(
      `analyticsSources/${key}/attempts/${digest([user.uid, body.attemptId])}`,
    );
    // Retry receipts remain valid even if the published content has since changed.
    if ((await ref.get()).exists)
      return NextResponse.json({ recorded: true, duplicate: true });
    const loaded = await loadSource(source);
    if (loaded.questions.length > 500) throw new Error("Invalid source size");
    if (source.kind === "frq") {
      const version = digest(
        body.responses.map((r) => [r.questionId, r.version]),
      );
      const saved = await db
        .doc(`analyticsSources/${key}/templates/${version}`)
        .get();
      if (saved.exists) {
        loaded.template = saved.data()!.template as FRQTemplate;
        loaded.questions = saved.data()!.questions as QuestionSnapshot[];
      }
    }
    const manifest = await db
      .doc(
        `analyticsSources/${key}/manifests/${digest(body.responses.map((r) => [r.questionId, r.version]))}`,
      )
      .get();
    if (manifest.exists && source.kind !== "frq")
      loaded.questions = manifest.data()!.questions as QuestionSnapshot[];
    let submissionId: string | null = null;
    let submittedAt = Timestamp.now();
    if (source.kind === "frq") {
      if (
        !body.submissionId ||
        !/^[a-zA-Z0-9_-]{1,200}$/.test(body.submissionId)
      )
        throw new Error("Missing FRQ submission");
      const matches = await Promise.all(
        ["ungraded-frqs", "graded-frqs", "self-graded-frqs"].map((c) =>
          db.doc(`${c}/${body.submissionId}`).get(),
        ),
      );
      const submission = matches.find((d) => d.exists)?.data();
      if (
        !submission ||
        submission.studentId !== user.uid ||
        submission.templateId !== source.id ||
        submission.subject !== source.subject ||
        submission.unitId !== source.unitId
      )
        throw new Error("Invalid FRQ submission");
      submissionId = body.submissionId;
      submittedAt = submission.submittedAt as Timestamp;
      const config = (await db.doc("analyticsConfig/collection").get()).data();
      const start = (config?.startedAt as Timestamp | undefined)?.toMillis();
      const at = submittedAt?.toMillis?.();
      if (
        !Number.isFinite(at) ||
        at > Date.now() + 60000 ||
        // Once collection starts, offline retries remain eligible indefinitely.
        // Before initialization, retain the recent-submission bootstrap guard.
        at < (start ?? Date.now() - 3_600_000)
      )
        throw new Error("Invalid FRQ submission date for complete analytics");
    }
    const seen = new Set<string>();
    const responses: ResponseRecord[] = [];
    for (const response of body.responses) {
      const q = loaded.questions.find(
        (q) => q.id === response.questionId && q.version === response.version,
      );
      if (!q || seen.has(q.id))
        throw new Error("Question changed or duplicate question");
      seen.add(q.id);
      const time = response.activeMs;
      if (
        time !== null &&
        (typeof time !== "number" ||
          !Number.isFinite(time) ||
          time < 0 ||
          time > 604800000)
      )
        throw new Error("Invalid active time");
      if (
        !Array.isArray(response.choices) ||
        response.choices.length > 26 ||
        response.choices.some((c) => typeof c !== "string" || c.length > 200)
      )
        throw new Error("Invalid choices");
      const choices = q.type === "frq" ? [] : response.choices;
      if (
        new Set(choices).size !== choices.length ||
        choices.some((id) => !q.options.some((o) => o.id === id)) ||
        (q.type === "mcq" && choices.length > 1)
      )
        throw new Error("Invalid answer choices");
      const correctIds = q.options.filter((o) => o.correct).map((o) => o.id);
      const correct = q.gradable
        ? correctIds.length === choices.length &&
          correctIds.every((id) => choices.includes(id))
        : null;
      responses.push({
        questionId: q.id,
        version: q.version,
        choices,
        correct,
        activeMs: time,
      });
    }
    // Tests are submitted as a whole; articles submit one complete block at a time.
    const expected =
      source.kind === "article"
        ? loaded.questions.filter(
            (q) =>
              q.id.split(":")[0] === responses[0]!.questionId.split(":")[0],
          )
        : loaded.questions;
    if (
      expected.length !== responses.length ||
      expected.some((q) => !seen.has(q.id))
    )
      throw new Error("Incomplete submission");
    const sourceRef = db.doc(`analyticsSources/${key}`);
    const configRef = db.doc("analyticsConfig/collection");
    await persistVersions(source, loaded.questions);
    await db.runTransaction(async (tx) => {
      const [existing, config] = await Promise.all([
        tx.get(ref),
        tx.get(configRef),
      ]);
      if (existing.exists) return;
      if (!config.exists) tx.create(configRef, { startedAt: Timestamp.now() });
      tx.set(sourceRef, { source, label: loaded.label }, { merge: true });
      tx.create(ref, {
        uid: user.uid,
        submittedAt,
        responses,
        ...(submissionId ? { submissionId } : {}),
        ...(loaded.template
          ? {
              template: JSON.parse(
                JSON.stringify(loaded.template),
              ) as FRQTemplate,
            }
          : {}),
      });
    });
    return NextResponse.json({ recorded: true });
  } catch (error) {
    console.error("Analytics recording failed", error);
    const message =
      error instanceof Error ? error.message : "Unable to record attempt";
    const invalid = /Invalid|Missing|changed|Incomplete|published|too old/.test(
      message,
    );
    return NextResponse.json(
      { error: invalid ? message : "Unable to record analytics" },
      { status: invalid ? 400 : 503 },
    );
  }
}

/** Historical rubric for the owner or staff; never a public student-record API. */
export async function GET(request: Request) {
  const user = await requireUser(request);
  if ("error" in user) return user.error;
  try {
    const url = new URL(request.url);
    const source = parseSource(
      JSON.parse(url.searchParams.get("source") ?? "null"),
    );
    const submissionId = url.searchParams.get("submissionId");
    if (
      !submissionId ||
      !/^[a-zA-Z0-9_-]{1,200}$/.test(submissionId) ||
      source.kind !== "frq"
    )
      throw new Error("Invalid submission");
    const db = getAdminDb();
    const role: unknown = (await db.doc(`users/${user.uid}`).get()).data()
      ?.access;
    if (role === "banned")
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    const doc = await db
      .collection(`analyticsSources/${sourceKey(source)}/attempts`)
      .where("submissionId", "==", submissionId)
      .limit(1)
      .get();
    const data = doc.docs[0]?.data();
    if (data && data.uid !== user.uid && !canViewAnalytics(role))
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    return NextResponse.json(
      { template: (data?.template as FRQTemplate | undefined) ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to read submitted rubric" },
      { status: 503 },
    );
  }
}
