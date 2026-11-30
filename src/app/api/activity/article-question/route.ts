import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { correctOptionIds } from "@/lib/questionAnswers";
import { isDocumentId, requireUser } from "@/lib/server/activityRequest";
import { awardAchievements } from "@/lib/server/awardAchievements";
import { dashboardDocumentPaths } from "@/types/dashboard";
import type { QuestionFormat } from "@/types/questions";

type SubmittedAnswers = Record<number, string[]>;

function parseAnswers(value: unknown): SubmittedAnswers | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const answers: SubmittedAnswers = {};
  for (const [index, answerIds] of Object.entries(value)) {
    if (!/^\d+$/.test(index) || !Array.isArray(answerIds)) return null;
    const parsed: string[] = [];
    for (const id of answerIds) {
      if (typeof id !== "string") return null;
      // A cleared FRQ field can arrive as [""]. Ignore blank values so it
      // cannot invalidate the MCQ answers submitted alongside it.
      if (id.length > 0) parsed.push(id);
    }
    answers[Number(index)] = parsed;
  }
  return answers;
}

/** Counts correct first attempts for article questions, once per student. */
export async function POST(request: NextRequest) {
  const caller = await requireUser(request);
  if ("error" in caller) return caller.error;

  const body = (await request.json().catch(() => null)) as {
    subject?: unknown;
    unitId?: unknown;
    chapterId?: unknown;
    instanceId?: unknown;
    answers?: unknown;
  } | null;
  const { subject, unitId, chapterId, instanceId } = body ?? {};
  const answers = parseAnswers(body?.answers);
  if (
    !isDocumentId(subject) || subject.length > 200 ||
    !isDocumentId(unitId) || unitId.length > 200 ||
    !isDocumentId(chapterId) || chapterId.length > 200 ||
    !isDocumentId(instanceId) || instanceId.length > 200 ||
    !answers
  ) {
    return NextResponse.json({ error: "Invalid article question submission" }, { status: 400 });
  }

  const adminDb = getAdminDb();
  const chapterRef = adminDb.collection("subjects").doc(subject)
    .collection("units").doc(unitId).collection("chapters").doc(chapterId);
  const chapter = await chapterRef.get();
  if (!chapter.exists) return NextResponse.json({ error: "Chapter not found" }, { status: 404 });

  const data = chapter.get("data") as { blocks?: Array<{ type?: unknown; data?: Record<string, unknown> }> } | undefined;
  const block = data?.blocks?.find((item) =>
    item.type === "questionsAddCard" && item.data?.instanceId === instanceId,
  );
  const questions = block?.data?.questions;
  if (!Array.isArray(questions)) {
    return NextResponse.json({ error: "Article question not found" }, { status: 404 });
  }

  const submittedAttempts = Object.entries(answers).flatMap(([rawIndex, selected]) => {
    const index = Number(rawIndex);
    const question = questions[index] as QuestionFormat | undefined;
    if (
      !question ||
      question.type === "frq" ||
      selected.length === 0 ||
      !Array.isArray(question.options) ||
      !Array.isArray(question.answers) ||
      !question.answers.every((answer) => typeof answer === "string")
    ) return [];
    const correctIds = correctOptionIds(question.options, question.answers);
    return [{
      index,
      correct: correctIds.length > 0 &&
        correctIds.length === selected.length &&
        correctIds.every((id) => selected.includes(id)),
    }];
  });
  if (submittedAttempts.length === 0) {
    return NextResponse.json({ counted: 0, alreadyRecorded: false });
  }

  const receiptRefs = submittedAttempts.map(({ index }) => {
    const key = createHash("sha256")
      .update(`${subject}\0${unitId}\0${chapterId}\0${instanceId}\0${index}`)
      .digest("hex");
    return adminDb.doc(`users/${caller.uid}/articleQuestionReceipts/${key}`);
  });
  const statsRef = adminDb.doc(dashboardDocumentPaths.stats(caller.uid));

  try {
    const result = await adminDb.runTransaction(async (transaction) => {
      const [stats, ...receipts] = await Promise.all([
        transaction.get(statsRef),
        ...receiptRefs.map((ref) => transaction.get(ref)),
      ]);
      const statsData = stats.data() ?? {};
      const freshAttempts = submittedAttempts.filter((_, index) => !receipts[index]?.exists);
      if (freshAttempts.length === 0) {
        return { counted: 0, alreadyRecorded: true };
      }

      const correctFirstAttempts = freshAttempts.filter((attempt) => attempt.correct);
      let newlyUnlocked: string[] = [];
      if (correctFirstAttempts.length > 0) {
        const problemsSolved = (typeof statsData.problemsSolved === "number" ? statsData.problemsSolved : 0) + correctFirstAttempts.length;
        newlyUnlocked = await awardAchievements(transaction, adminDb, caller.uid, {
          ...statsData,
          problemsSolved,
        });
      }

      freshAttempts.forEach((attempt) => {
        const receiptIndex = submittedAttempts.indexOf(attempt);
        transaction.create(receiptRefs[receiptIndex]!, {
          subject,
          unitId,
          chapterId,
          instanceId,
          questionIndex: attempt.index,
          correct: attempt.correct,
          recordedAt: FieldValue.serverTimestamp(),
        });
      });
      if (correctFirstAttempts.length > 0) {
        transaction.set(statsRef, {
          problemsSolved: FieldValue.increment(correctFirstAttempts.length),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      return { counted: correctFirstAttempts.length, alreadyRecorded: false, newlyUnlocked };
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Unable to record article question answers", error);
    return NextResponse.json({ error: "Unable to record article question answers" }, { status: 500 });
  }
}
