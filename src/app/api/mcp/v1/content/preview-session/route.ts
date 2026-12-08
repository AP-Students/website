import { type NextRequest, NextResponse } from "next/server";
import { authenticate, jsonError, requireScopedCourse } from "@/lib/mcpApi";
import { getAdminDb } from "@/lib/mcpAdmin";
import {
  isPlainContentType,
  isValidDocumentId,
  issuePreviewToken,
  plainContentPath,
  type PlainContentDestination,
} from "@/lib/plainContent";

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;

  const rawBody: unknown = await request.json().catch(() => null);
  if (!isObjectRecord(rawBody)) {
    return jsonError(
      422,
      "INVALID_REQUEST",
      "Request body must be a JSON object.",
    );
  }

  const nestedDest = isObjectRecord(rawBody.destination)
    ? rawBody.destination
    : rawBody;
  const contentType = rawBody.contentType ?? nestedDest.contentType;
  const subjectSlug = nestedDest.subjectSlug ?? rawBody.subjectSlug;
  const unitId = nestedDest.unitId ?? rawBody.unitId;
  const contentId = nestedDest.contentId ?? rawBody.contentId;

  if (!isPlainContentType(contentType)) {
    return jsonError(
      422,
      "INVALID_CONTENT_TYPE",
      "contentType must be chapter, test, or frq.",
    );
  }
  if (
    !isValidDocumentId(subjectSlug) ||
    !isValidDocumentId(unitId) ||
    !isValidDocumentId(contentId)
  ) {
    return jsonError(
      422,
      "INVALID_DESTINATION",
      "Valid destination subjectSlug, unitId, and contentId are required.",
    );
  }

  const denied = requireScopedCourse(auth, subjectSlug);
  if (denied) return denied;

  const destination: PlainContentDestination = {
    subjectSlug,
    unitId,
    contentId,
  };
  const snap = await getAdminDb()
    .doc(plainContentPath(contentType, destination))
    .get();
  if (!snap.exists) {
    return jsonError(404, "CONTENT_NOT_FOUND", "Content not found.");
  }

  const { url, expiresAt } = issuePreviewToken({
    ...destination,
    contentType,
    uid: auth.uid,
  });

  return NextResponse.json(
    { url, expiresAt },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
