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
    if (answerIds.some((id) => typeof id !== "string" || id.length === 0)) {
      return null;
    }
    answers[Number(index)] = answerIds as string[];
  }
  return answers;
}

/** Counts each correctly answered article question once per student. */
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

  const correctIndexes = Object.entries(answers).flatMap(([rawIndex, selected]) => {
    const index = Number(rawIndex);
    const question = questions[index] as QuestionFormat | undefined;
    if (
      !question ||
      question.type === "frq" ||
      !Array.isArray(question.options) ||
      !Array.isArray(question.answers) ||
      !question.answers.every((answer) => typeof answer === "string")
    ) return [];
    const correctIds = correctOptionIds(question.options, question.answers);
    const isCorrect = correctIds.length > 0 &&
      correctIds.length === selected.length &&
      correctIds.every((id) => selected.includes(id));
    return isCorrect ? [index] : [];
  });
  if (correctIndexes.length === 0) {
    return NextResponse.json({ counted: 0, alreadyRecorded: true });
  }

  const receiptRefs = correctIndexes.map((index) => {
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
      const freshIndexes = correctIndexes.filter((_, index) => !receipts[index]?.exists);
      if (freshIndexes.length === 0) {
        return { counted: 0, alreadyRecorded: true };
      }

      const problemsSolved = (typeof statsData.problemsSolved === "number" ? statsData.problemsSolved : 0) + freshIndexes.length;
      const newlyUnlocked = await awardAchievements(transaction, adminDb, caller.uid, {
        ...statsData,
        problemsSolved,
      });
      freshIndexes.forEach((questionIndex) => {
        const receiptIndex = correctIndexes.indexOf(questionIndex);
        transaction.create(receiptRefs[receiptIndex]!, {
          subject,
          unitId,
          chapterId,
          instanceId,
          questionIndex,
          recordedAt: FieldValue.serverTimestamp(),
        });
      });
      transaction.set(statsRef, {
        problemsSolved: FieldValue.increment(freshIndexes.length),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { counted: freshIndexes.length, alreadyRecorded: false, newlyUnlocked };
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Unable to record article question answers", error);
    return NextResponse.json({ error: "Unable to record article question answers" }, { status: 500 });
  }
}
