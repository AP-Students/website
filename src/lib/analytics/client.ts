"use client";
import { auth } from "@/lib/firebase";
import {
  canonical,
  frqVersionContent,
  mcqVersionContent,
  withQuestionIds,
  type AnalyticsSource,
} from "./model";
import { getStudentFacingQuestions } from "../frq/template";
import type { FRQTemplate } from "@/types/frq";
import type { QuestionFormat } from "@/types/questions";

export const hash = async (value: unknown) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(canonical(value)),
      ),
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
export async function authenticatedFetch(path: string, init: RequestInit = {}) {
  // The dashboard's cached profile can load before Firebase restores its session.
  await auth.authStateReady();
  const caller = auth.currentUser;
  const token = await caller?.getIdToken();
  if (!token) throw new Error("Sign in to continue");
  if (auth.currentUser?.uid !== caller?.uid)
    throw new Error("Sign-in changed; retry the request");
  const result = await fetch(path, {
    signal: AbortSignal.timeout(15000),
    ...init,
    cache: "no-store",
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });
  const body = (await result.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!result.ok)
    throw Object.assign(new Error(String(body?.error ?? "Request failed")), {
      status: result.status,
    });
  if (!body) throw new Error("Invalid analytics response");
  return body;
}
type Pending = {
  uid: string;
  body: {
    attemptId: string;
    source: AnalyticsSource;
    responses: {
      questionId: string;
      version: string;
      choices: string[];
      activeMs: number | null;
    }[];
    submissionId?: string;
  };
};
const pendingKey = (uid: string) => `fivehive-analytics-pending:${uid}`;
const read = (uid: string): Pending[] => {
  try {
    return JSON.parse(
      localStorage.getItem(pendingKey(uid)) ?? "[]",
    ) as Pending[];
  } catch {
    return [];
  }
};
const sending = new Map<string, Promise<void>>();
const removePending = (uid: string, attemptId: string) =>
  localStorage.setItem(
    pendingKey(uid),
    JSON.stringify(read(uid).filter((x) => x.body.attemptId !== attemptId)),
  );
export function flushAnalytics(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return Promise.resolve();
  const running = sending.get(uid);
  if (running) return running;
  const delivery = (async () => {
    const tried = new Set<string>();
    for (;;) {
      // Re-read after every delivery to include attempts enqueued during a flush.
      const item: Pending | undefined = read(uid).find(
        (x) => x.uid === uid && !tried.has(x.body.attemptId),
      );
      if (!item) break;
      if (auth.currentUser?.uid !== uid || item.uid !== uid) break;
      tried.add(item.body.attemptId);
      try {
        await authenticatedFetch("/api/analytics/attempts", {
          method: "POST",
          body: JSON.stringify(item.body),
        });
        removePending(uid, item.body.attemptId);
      } catch (error) {
        console.error("Unable to sync question analytics", error);
        const status = (error as { status?: number }).status;
        // Auth restoration, throttling and server outages can recover later.
        if (status && [400, 404, 413, 422].includes(status))
          removePending(uid, item.body.attemptId);
      }
    }
  })().finally(() => {
    sending.delete(uid);
  });
  sending.set(uid, delivery);
  return delivery;
}

type SubmittedTemplate = {
  submissionId: string;
  source: string;
  template: FRQTemplate;
};
const submittedTemplates = new Map<string, SubmittedTemplate>();
const templateKey = (uid: string) => `fivehive-frq-submitted-template:${uid}`;
function rememberSubmittedTemplate(
  uid: string,
  submissionId: string,
  source: AnalyticsSource,
  template: FRQTemplate,
) {
  // Keep the latest local submission available for immediate self-grading, even
  // if analytics is offline. This contains the rubric, never student answers.
  const value = { submissionId, source: canonical(source), template };
  submittedTemplates.set(uid, value);
  try {
    sessionStorage.setItem(templateKey(uid), JSON.stringify(value));
  } catch {
    /* Memory still covers navigation. */
  }
}
export async function prepareAnalytics(source: AnalyticsSource) {
  if (auth.currentUser)
    await authenticatedFetch("/api/analytics/sources", {
      method: "POST",
      body: JSON.stringify(source),
    });
}
export async function recordQuestionAttempt(input: {
  source?: AnalyticsSource;
  questions?: QuestionFormat[];
  blockId?: string;
  answers?: Record<number, string[]>;
  times: Record<string, number>;
  template?: FRQTemplate;
  submissionId?: string;
  attemptId: string;
}) {
  const uid = auth.currentUser?.uid;
  if (!uid || !input.source) return;
  try {
    const { source, times, template } = input;
    if (template && input.submissionId)
      rememberSubmittedTemplate(uid, input.submissionId, source, template);
    const responses = template
      ? await Promise.all(
          getStudentFacingQuestions(template).map(async (q) => ({
            questionId: q.id,
            version: await hash(frqVersionContent(template, q)),
            choices: [],
            activeMs: times[q.id] ?? null,
          })),
        )
      : await Promise.all(
          withQuestionIds(input.questions ?? []).map(async (q, i) => ({
            questionId: `${input.blockId ? `${input.blockId}:` : ""}${q.analyticsId!}`,
            version: await hash(mcqVersionContent(q)),
            choices: q.type === "frq" ? [] : (input.answers?.[i] ?? []),
            activeMs: times[String(i)] ?? null,
          })),
        );
    const item: Pending = {
      uid,
      body: {
        attemptId: input.attemptId,
        source,
        responses,
        ...(input.submissionId ? { submissionId: input.submissionId } : {}),
      },
    };
    if (auth.currentUser?.uid !== uid) return;
    const pending = read(uid);
    if (!pending.some((x) => x.body.attemptId === item.body.attemptId))
      pending.push(item);
    // A failed local persistence still gets an immediate delivery attempt.
    try {
      localStorage.setItem(pendingKey(uid), JSON.stringify(pending));
    } catch {
      await authenticatedFetch("/api/analytics/attempts", {
        method: "POST",
        body: JSON.stringify(item.body),
      });
      return;
    }
    await flushAnalytics();
  } catch (error) {
    console.error(
      "Question analytics recording failed; student submission is unchanged",
      error,
    );
  }
}
export async function submittedFrqTemplate(
  source: AnalyticsSource,
  submissionId: string,
): Promise<FRQTemplate | null> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (uid) {
    let cached = submittedTemplates.get(uid);
    if (!cached) {
      try {
        cached = JSON.parse(
          sessionStorage.getItem(templateKey(uid)) ?? "null",
        ) as SubmittedTemplate | undefined;
      } catch {
        /* Use the server instead. */
      }
    }
    if (
      cached?.submissionId === submissionId &&
      cached.source === canonical(source)
    )
      return cached.template;
  }
  const params = new URLSearchParams({
    source: JSON.stringify(source),
    submissionId,
  });
  const data = await authenticatedFetch(
    `/api/analytics/attempts?${params.toString()}`,
    { signal: AbortSignal.timeout(3000) },
  );
  return data.template as FRQTemplate | null;
}
