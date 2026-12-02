"use client";
import { getDoc } from "firebase/firestore";
import { submittedFrqTemplate } from "@/lib/analytics/client";
import { getFrqTemplateDocRef } from "@/lib/firestore/frqRefs";
import { normalizeFrqTemplate } from "./template";
import type { GradableFRQSubmission } from "@/types/frq";

/** Prefer the submitted rubric; analytics availability must not block grading or feedback. */
export async function loadSubmissionTemplate(
  submission: Pick<
    GradableFRQSubmission,
    "id" | "subject" | "unitId" | "templateId"
  >,
) {
  try {
    const submitted = await submittedFrqTemplate(
      {
        kind: "frq",
        subject: submission.subject,
        unitId: submission.unitId,
        id: submission.templateId,
      },
      submission.id!,
    );
    if (submitted) return submitted;
  } catch (error) {
    console.warn(
      "Submitted rubric unavailable; loading the existing FRQ template",
      error,
    );
  }
  const snapshot = await getDoc(
    getFrqTemplateDocRef(
      submission.subject,
      submission.unitId,
      submission.templateId,
    ),
  );
  return snapshot.exists()
    ? normalizeFrqTemplate(snapshot.data(), {
        id: snapshot.id,
        subject: submission.subject,
        unitId: submission.unitId,
      })
    : null;
}
