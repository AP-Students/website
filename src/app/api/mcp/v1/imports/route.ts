/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
import { randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import {
  authenticate,
  hashSecret,
  jsonError,
  requireScopedCourse,
} from "@/lib/mcpApi";
import { getAdminDb } from "@/lib/mcpAdmin";
import { validateMcpSchema } from "@/lib/mcpSchema";
import { destinationError } from "@/lib/mcpDestination";
import {
  prepareRevision,
  revisionInputError,
  revisionHash,
  revisionLinks,
} from "@/lib/mcpRevision";

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  if (!body?.content || !body.destination || !body.contentType)
    return jsonError(
      422,
      "INVALID_IMPORT",
      "Content, type, and destination are required.",
    );
  const inputError = revisionInputError(body, true);
  if (inputError) return jsonError(422, inputError.code === "TITLE_REQUIRED" ? inputError.code : "INVALID_IMPORT", inputError.message);
  const invalid = destinationError(body.destination);
  if (invalid) return jsonError(422, "INVALID_DESTINATION", invalid);
  const denied = requireScopedCourse(auth, body.destination.subjectSlug);
  if (denied) return denied;
  const structural = validateMcpSchema(body.contentType, body.content);
  if (structural.length)
    return jsonError(
      422,
      "INVALID_CONTENT",
      "Content does not match the supported format.",
      structural,
    );
  const metadata: { title?: string; author?: string } = {
    ...body.metadata,
    title: body.metadata?.title ?? body.metadata?.chapterTitle,
  };
  const key = request.headers.get("idempotency-key");
  if (!key)
    return jsonError(
      400,
      "IDEMPOTENCY_REQUIRED",
      "Idempotency-Key is required.",
    );
  const db = getAdminDb();
  const claimRef = db.doc(
    `mcpImportIdempotency/${hashSecret(JSON.stringify([auth.uid, key]))}`,
  );
  const requestHash = revisionHash(body);
  const id = body.preparedImportId ?? randomUUID();
  if (typeof id !== "string" || !/^[\w-]+$/.test(id))
    return jsonError(422, "INVALID_IMPORT", "Invalid staging ID.");
  const importRef = db.doc(`mcpImports/${id}`);
  const result = await db.runTransaction(async (tx) => {
    const [claimSnap, preparedSnap, subjectSnap, unitSnap] = await Promise.all([
      tx.get(claimRef),
      tx.get(importRef),
      tx.get(db.doc(`subjects/${body.destination.subjectSlug}`)),
      tx.get(
        db.doc(
          `subjects/${body.destination.subjectSlug}/units/${body.destination.unitId}`,
        ),
      ),
    ]);
    const claim = claimSnap.data();
    if (claim)
      return claim.requestHash === requestHash
        ? {
            id: String(claim.importId),
            hash: String(claim.revisionHash),
            created: false,
          }
        : { error: "IDEMPOTENCY_CONFLICT" };
    if (!subjectSnap.exists || !unitSnap.exists)
      return { error: "DESTINATION_NOT_FOUND" };
    const prepared = preparedSnap.data();
    if (
      body.preparedImportId &&
      (!prepared ||
        prepared.ownerUid !== auth.uid ||
        prepared.state !== "staging" ||
        prepared.artifactId !== body.artifactId ||
        prepared.destination.subjectSlug !== body.destination.subjectSlug ||
        prepared.destination.unitId !== body.destination.unitId)
    )
      return { error: "INVALID_PREPARED_IMPORT" };
    const destination = {
      ...body.destination,
      contentId: body.destination.contentId ?? randomUUID(),
      mode: body.destination.mode ?? "create",
      baseRevisionId: body.destination.baseRevisionId ?? null,
    };
    const record = prepareRevision({
      id,
      importId: id,
      revisionId: id,
      ownerUid: auth.uid,
      artifactId: body.artifactId ?? null,
      contentType: body.contentType,
      content: body.content,
      metadata,
      destination,
      assetBindings: body.assetBindings ?? [],
      sourceMap: body.sourceMap ?? [],
      resolutions: body.resolutions ?? [],
      diagnostics: body.diagnostics ?? [],
      reviewedArtifactHash: body.reviewedArtifactHash ?? null,
      state: "draft",
      latestRevisionId: id,
      idempotencyKey: key,
    }, id);
    const hash = record.revisionHash;
    const stored = {
      ...record,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    tx.set(importRef, stored);
    tx.create(db.doc(`contentRevisions/${id}`), { ...stored, immutable: true });
    tx.create(claimRef, {
      ownerUid: auth.uid,
      requestHash,
      importId: id,
      revisionHash: hash,
    });
    return { id, hash, created: true };
  });
  if ("error" in result)
    return jsonError(
      result.error === "DESTINATION_NOT_FOUND" ? 404 : 409,
      result.error!,
      "The import could not be staged; inspect its destination or idempotency key.",
    );
  return NextResponse.json(
    {
      ...revisionLinks(result.id, result.id),
      revisionHash: result.hash,
      state: "draft",
    },
    { status: result.created ? 201 : 200 },
  );
}
