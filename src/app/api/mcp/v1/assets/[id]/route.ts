/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
import { type NextRequest, NextResponse } from "next/server";
import { jsonError } from "@/lib/mcpApi";
import { getAdminDb, getAdminStorage } from "@/lib/mcpAdmin";
import { publishedContentPath } from "@/lib/mcpDestination";
import { previewAuth } from "@/lib/mcpPreview";
import { createHash } from "node:crypto";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const revisionId = request.nextUrl.searchParams.get("revisionId");
  if (!revisionId) return jsonError(422, "REVISION_REQUIRED", "revisionId is required for asset access.");
  const revision = (await getAdminDb().doc(`contentRevisions/${revisionId}`).get()).data();
  if (!revision) return jsonError(404, "REVISION_NOT_FOUND", "Revision not found.");
  const bindings = revision.assetBindings as Array<{ assetId?: string; websiteAsset?: { storagePath?: string; contentType?: string } }> | undefined;
  if (!bindings?.some((binding) => binding.assetId === params.id)) return jsonError(403, "ASSET_FORBIDDEN", "The revision does not reference this image.");
  const destination = revision.destination as { subjectSlug: string; unitId: string; contentId: string };
  const livePath = publishedContentPath(revision.contentType, destination);
  const live = livePath
    ? (await getAdminDb().doc(livePath).get()).data()
    : undefined;
  const publicRevision = revision.state === "published" && live?.isPublic === true && live.currentRevisionId === revisionId;
  if (!publicRevision) {
    const denied = await previewAuth(request, revisionId, String(revision.ownerUid), destination.subjectSlug, true);
    if (denied) return denied;
  }
  const importId = String(revision.importId ?? revision.id ?? revisionId);
  const asset = (await getAdminDb().doc(`contentAssets/${importId}_${params.id}`).get()).data();
  if (!asset || asset.ownerUid !== revision.ownerUid) return jsonError(404, "ASSET_NOT_FOUND", "Image not found.");
  const bound = bindings.find(binding => binding.assetId === params.id)?.websiteAsset;
  const path: unknown = bound?.storagePath ?? asset.path;
  if (typeof path !== "string" || !path.startsWith(`mcp-assets/${revision.ownerUid}/${importId}/`)) return jsonError(403, "ASSET_FORBIDDEN", "The asset binding is outside this import.");
  const [bytes] = await getAdminStorage().bucket().file(path).download();
  const headers: Record<string, string> = { "Content-Type": bound?.contentType ?? asset.contentType, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
  headers.ETag = `"${createHash("sha256").update(bytes).digest("hex")}"`;
  // Also used by MCP preview evidence to notice changed image bytes. Always
  // authorize above before serving a conditional response from this route.
  if (request.headers.get("if-none-match")?.split(",").some(value => value.trim().replace(/^W\//, "") === headers.ETag || value.trim() === "*"))
    return new NextResponse(null, { status: 304, headers });
  if (asset.contentType === "image/svg+xml") {
    headers["Content-Disposition"] = "attachment";
    headers["Content-Security-Policy"] = "sandbox; default-src 'none'";
  }
  return new NextResponse(bytes as unknown as BodyInit, { headers });
}
