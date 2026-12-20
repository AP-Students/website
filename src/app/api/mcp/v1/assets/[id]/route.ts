import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { authenticate, jsonError, requireScopedCourse } from "@/lib/mcpApi";
import { getAdminDb, getAdminStorage } from "@/lib/mcpAdmin";
import { publishedContentPath } from "@/lib/mcpDestination";

type Binding = { assetId?: string; websiteAsset?: { storagePath?: string; contentType?: string } };
type LegacyRevision = {
  ownerUid: string; importId?: string; id?: string; state?: string;
  contentType: string; assetBindings?: Binding[];
  destination: { subjectSlug: string; unitId: string; contentId: string };
};

function referencesAsset(value: unknown, id: string, revisionId: string): boolean {
  if (typeof value === "string") {
    // References can be standalone file URLs or embedded in rich-text HTML.
    return [...value.matchAll(/(?:https?:\/\/[^\s"'<>]+)?\/api\/mcp\/v1\/assets\/[^\s"'<>]+/g)]
      .some(([url]) => {
        try {
          const parsed = new URL(url.replaceAll("&amp;", "&"), "https://fivehive.org");
          return parsed.pathname === `/api/mcp/v1/assets/${encodeURIComponent(id)}` &&
            parsed.searchParams.get("revisionId") === revisionId;
        } catch { return false; }
      });
  }
  if (Array.isArray(value)) return value.some(child => referencesAsset(child, id, revisionId));
  return Boolean(value && typeof value === "object" &&
    Object.values(value).some(child => referencesAsset(child, id, revisionId)));
}

// Read-only compatibility for URLs saved before ordinary Storage uploads.
// New content never needs an import record or a revision-bound image.
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const revisionId = request.nextUrl.searchParams.get("revisionId");
  if (!revisionId || !/^[\w-]+$/.test(revisionId) || !/^[\w.-]+$/.test(params.id))
    return jsonError(422, "REVISION_REQUIRED", "A valid revision and asset ID are required.");
  const db = getAdminDb();
  const revision = (await db.doc(`contentRevisions/${revisionId}`).get()).data() as LegacyRevision | undefined;
  if (!revision) return jsonError(404, "ASSET_NOT_FOUND", "Image not found.");
  const binding = revision.assetBindings?.find(item => item.assetId === params.id);
  if (!binding) return jsonError(404, "ASSET_NOT_FOUND", "Image not found.");
  const livePath = publishedContentPath(revision.contentType, revision.destination);
  const live = livePath ? (await db.doc(livePath).get()).data() : undefined;
  if (!live || !referencesAsset(live, params.id, revisionId))
    return jsonError(404, "ASSET_NOT_FOUND", "Image is no longer referenced by this content.");
  if (live.isPublic !== true || revision.state !== "published") {
    const auth = await authenticate(request);
    if (auth instanceof NextResponse) return auth;
    const denied = requireScopedCourse(auth, revision.destination.subjectSlug);
    if (denied) return denied;
  }
  const importId = revision.importId ?? revision.id ?? revisionId;
  const asset = (await db.doc(`contentAssets/${importId}_${params.id}`).get()).data() as
    { ownerUid: string; path: string; contentType: string } | undefined;
  if (!asset || asset.ownerUid !== revision.ownerUid) return jsonError(404, "ASSET_NOT_FOUND", "Image not found.");
  const path = binding.websiteAsset?.storagePath ?? asset.path;
  if (!path.startsWith(`mcp-assets/${revision.ownerUid}/${importId}/`) || path.split("/").includes(".."))
    return jsonError(403, "ASSET_FORBIDDEN", "Invalid image binding.");
  const [bytes] = await getAdminStorage().bucket().file(path).download();
  const contentType = binding.websiteAsset?.contentType ?? asset.contentType;
  const headers: Record<string, string> = {
    "Content-Type": contentType, "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    ETag: `"${createHash("sha256").update(bytes).digest("hex")}"`,
  };
  if (contentType === "image/svg+xml") {
    headers["Content-Disposition"] = "attachment";
    headers["Content-Security-Policy"] = "sandbox; default-src 'none'";
  }
  if (request.headers.get("if-none-match")?.split(",").some(value =>
    value.trim().replace(/^W\//, "") === headers.ETag || value.trim() === "*"))
    return new NextResponse(null, { status: 304, headers });
  return new NextResponse(bytes as unknown as BodyInit, { headers });
}
