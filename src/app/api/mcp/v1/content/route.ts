import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, jsonError, requireScopedCourse } from "@/lib/mcpApi";
import { getAdminDb } from "@/lib/mcpAdmin";
import { validateMcpSchema } from "@/lib/mcpSchema";
import { restoreChapterTables } from "@/lib/chapter-tables";
import {
  buildPlainDocument,
  buildPlainListingEntry,
  findListingEntry,
  formatPlainContentResponse,
  isPlainContentType,
  isValidDocumentId,
  plainContentCollection,
  plainContentPath,
  upsertPlainListing,
  type PlainContentDestination,
} from "@/lib/plainContent";

class PlainContentError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function newContentId(): string {
  return randomBytes(8).toString("hex");
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;

  const params = request.nextUrl.searchParams;
  const subjectSlug = params.get("subjectSlug");
  const unitId = params.get("unitId");
  const contentType = params.get("contentType");
  const contentId = params.get("contentId");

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
      "Valid subjectSlug, unitId, and contentId query parameters are required.",
    );
  }

  const denied = requireScopedCourse(auth, subjectSlug);
  if (denied) return denied;

  const destination: PlainContentDestination = {
    subjectSlug,
    unitId,
    contentId,
  };
  const db = getAdminDb();
  const [subjectSnap, unitSnap, liveSnap] = await Promise.all([
    db.doc(`subjects/${subjectSlug}`).get(),
    db.doc(`subjects/${subjectSlug}/units/${unitId}`).get(),
    db.doc(plainContentPath(contentType, destination)).get(),
  ]);

  if (!liveSnap.exists) {
    return jsonError(404, "CONTENT_NOT_FOUND", "Content not found.");
  }

  const docData = (liveSnap.data() ?? {}) as Record<string, unknown>;
  const contentVersion = liveSnap.updateTime?.toDate().toISOString() ?? null;

  return NextResponse.json(
    formatPlainContentResponse({
      contentType,
      destination,
      docData,
      contentVersion,
      subjectData: subjectSnap.exists
        ? ((subjectSnap.data() ?? {}) as Record<string, unknown>)
        : null,
      unitData: unitSnap.exists
        ? ((unitSnap.data() ?? {}) as Record<string, unknown>)
        : null,
    }),
    { headers: { "Cache-Control": "private, no-store" } },
  );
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

  const contentType = rawBody.contentType;
  if (!isPlainContentType(contentType)) {
    return jsonError(
      422,
      "INVALID_CONTENT_TYPE",
      "contentType must be chapter, test, or frq.",
    );
  }

  const rawDestination = rawBody.destination;
  if (!isObjectRecord(rawDestination)) {
    return jsonError(
      422,
      "INVALID_DESTINATION",
      "destination must be an object.",
    );
  }

  const subjectSlug = rawDestination.subjectSlug;
  const unitId = rawDestination.unitId;
  const mode = rawDestination.mode;
  if (!isValidDocumentId(subjectSlug) || !isValidDocumentId(unitId)) {
    return jsonError(
      422,
      "INVALID_DESTINATION",
      "Valid destination subjectSlug and unitId are required.",
    );
  }
  if (mode !== "create" && mode !== "update") {
    return jsonError(
      422,
      "INVALID_DESTINATION",
      "destination.mode must be create or update.",
    );
  }

  let contentId: string;
  if (mode === "update") {
    if (!isValidDocumentId(rawDestination.contentId)) {
      return jsonError(
        422,
        "INVALID_DESTINATION",
        "Update requests require a valid destination.contentId.",
      );
    }
    contentId = rawDestination.contentId;
  } else if (
    rawDestination.contentId !== undefined &&
    rawDestination.contentId !== null
  ) {
    if (!isValidDocumentId(rawDestination.contentId)) {
      return jsonError(
        422,
        "INVALID_DESTINATION",
        "destination.contentId must be a valid document ID.",
      );
    }
    contentId = rawDestination.contentId;
  } else {
    contentId = newContentId();
  }

  const denied = requireScopedCourse(auth, subjectSlug);
  if (denied) return denied;

  const expectedUpdatedAt = rawBody.expectedUpdatedAt;
  if (mode === "update") {
    if (
      typeof expectedUpdatedAt !== "string" ||
      expectedUpdatedAt.trim().length === 0
    ) {
      return jsonError(
        422,
        "EXPECTED_UPDATED_AT_REQUIRED",
        "expectedUpdatedAt is required when updating content.",
      );
    }
  }

  const rawMetadata = rawBody.metadata;
  if (!isObjectRecord(rawMetadata)) {
    return jsonError(422, "TITLE_REQUIRED", "metadata.title is required.");
  }
  const rawTitle = rawMetadata.title;
  if (typeof rawTitle !== "string" || !rawTitle.trim()) {
    return jsonError(422, "TITLE_REQUIRED", "metadata.title is required.");
  }
  const title = rawTitle.trim();
  const rawAuthor = rawMetadata.author;
  if (rawAuthor !== undefined && typeof rawAuthor !== "string") {
    return jsonError(
      422,
      "INVALID_METADATA",
      "metadata.author must be a string when provided.",
    );
  }

  const rawContent = rawBody.content;
  if (!isObjectRecord(rawContent)) {
    return jsonError(
      422,
      "INVALID_CONTENT",
      "content must be a JSON object.",
    );
  }

  const normalizedContent =
    contentType === "chapter"
      ? restoreChapterTables(rawContent)
      : rawContent;
  const schemaErrors = validateMcpSchema(contentType, normalizedContent);
  if (schemaErrors.length > 0) {
    return jsonError(
      422,
      "INVALID_CONTENT",
      "Content failed schema validation.",
      schemaErrors,
    );
  }

  const destination: PlainContentDestination = {
    subjectSlug,
    unitId,
    contentId,
  };
  const db = getAdminDb();
  const subjectRef = db.doc(`subjects/${subjectSlug}`);
  const unitRef = db.doc(`subjects/${subjectSlug}/units/${unitId}`);
  const liveRef = db.doc(plainContentPath(contentType, destination));

  try {
    await db.runTransaction(async (tx) => {
      const [subjectSnap, unitSnap, liveSnap] = await Promise.all([
        tx.get(subjectRef),
        tx.get(unitRef),
        tx.get(liveRef),
      ]);

      if (!subjectSnap.exists || !unitSnap.exists) {
        throw new PlainContentError(
          404,
          "DESTINATION_NOT_FOUND",
          "The destination subject or unit does not exist.",
        );
      }

      const subjectData = (subjectSnap.data() ?? {}) as Record<
        string,
        unknown
      >;
      const subjectUnits: unknown[] = Array.isArray(subjectData.units)
        ? subjectData.units
        : [];
      const embeddedIndex = subjectUnits.findIndex(
        (item) =>
          item &&
          typeof item === "object" &&
          (item as Record<string, unknown>).id === unitId,
      );
      if (embeddedIndex < 0) {
        throw new PlainContentError(
          404,
          "DESTINATION_NOT_FOUND",
          "The destination unit was not found on the subject.",
        );
      }

      const unitData = (unitSnap.data() ?? {}) as Record<string, unknown>;
      const embeddedUnit = subjectUnits[embeddedIndex] as Record<
        string,
        unknown
      >;
      const existingDoc = liveSnap.exists
        ? ((liveSnap.data() ?? {}) as Record<string, unknown>)
        : null;
      const existingUnitListing = findListingEntry(
        unitData,
        contentType,
        contentId,
      );
      const existingSubjectListing = findListingEntry(
        embeddedUnit,
        contentType,
        contentId,
      );

      let isPublic: boolean;
      if (mode === "create") {
        if (liveSnap.exists) {
          throw new PlainContentError(
            409,
            "CONTENT_ALREADY_EXISTS",
            "Create requests cannot overwrite existing content.",
          );
        }
        isPublic = false;
      } else {
        if (!liveSnap.exists || !existingDoc) {
          throw new PlainContentError(
            404,
            "CONTENT_NOT_FOUND",
            "Content not found.",
          );
        }
        const currentUpdatedAt =
          liveSnap.updateTime?.toDate().toISOString() ?? null;
        if (!currentUpdatedAt || expectedUpdatedAt !== currentUpdatedAt) {
          throw new PlainContentError(
            409,
            "VERSION_CONFLICT",
            "The content changed after your last read; reread before updating.",
          );
        }
        isPublic =
          typeof existingDoc.isPublic === "boolean"
            ? existingDoc.isPublic
            : (existingUnitListing?.isPublic ??
                existingSubjectListing?.isPublic) === true;
      }

      const now = FieldValue.serverTimestamp();
      const nextDoc = buildPlainDocument({
        contentType,
        destination,
        metadata: {
          title,
          ...(rawAuthor !== undefined ? { author: rawAuthor } : {}),
        },
        content: normalizedContent,
        isPublic,
        existingDoc,
        nowValue: now,
      });

      const field = plainContentCollection(contentType);
      const nextUnitListingEntry = buildPlainListingEntry({
        contentType,
        contentId,
        title,
        isPublic,
        existingEntry: existingUnitListing ?? existingSubjectListing,
      });
      const nextSubjectListingEntry = buildPlainListingEntry({
        contentType,
        contentId,
        title,
        isPublic,
        existingEntry: existingSubjectListing ?? existingUnitListing,
      });

      const nextUnitList = upsertPlainListing(
        unitData[field],
        nextUnitListingEntry,
        contentId,
      );
      const nextEmbeddedUnit = {
        ...embeddedUnit,
        [field]: upsertPlainListing(
          embeddedUnit[field],
          nextSubjectListingEntry,
          contentId,
        ),
      };
      const nextSubjectUnits = subjectUnits.map((item, idx) =>
        idx === embeddedIndex ? nextEmbeddedUnit : item,
      );

      tx.set(liveRef, nextDoc, { merge: false });
      tx.update(unitRef, { [field]: nextUnitList, updatedAt: now });
      tx.update(subjectRef, { units: nextSubjectUnits, updatedAt: now });
    });
  } catch (error) {
    if (error instanceof PlainContentError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("Failed to save content", error);
    return jsonError(
      503,
      "CONTENT_SAVE_FAILED",
      "The content transaction could not be completed.",
    );
  }

  const [savedSubjectSnap, savedUnitSnap, savedLiveSnap] = await Promise.all([
    subjectRef.get(),
    unitRef.get(),
    liveRef.get(),
  ]);

  const savedDocData = (savedLiveSnap.data() ?? {}) as Record<string, unknown>;
  const contentVersion =
    savedLiveSnap.updateTime?.toDate().toISOString() ?? null;

  return NextResponse.json(
    formatPlainContentResponse({
      contentType,
      destination,
      docData: savedDocData,
      contentVersion,
      subjectData: savedSubjectSnap.exists
        ? ((savedSubjectSnap.data() ?? {}) as Record<string, unknown>)
        : null,
      unitData: savedUnitSnap.exists
        ? ((savedUnitSnap.data() ?? {}) as Record<string, unknown>)
        : null,
    }),
    {
      status: mode === "create" ? 201 : 200,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
