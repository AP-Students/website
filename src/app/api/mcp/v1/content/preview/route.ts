import { type NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/mcpAdmin";
import { jsonError } from "@/lib/mcpApi";
import { verifyPreviewToken, plainContentPath, formatPlainContentResponse } from "@/lib/plainContent";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const verified = verifyPreviewToken(token);
  if (!verified.ok) return jsonError(401, verified.code, verified.message);
  const target = verified.payload;
  const db = getAdminDb();
  const profile = (await db.doc(`users/${target.uid}`).get()).data();
  if (!profile || profile.banned || !["admin", "member"].includes(String(profile.access)))
    return jsonError(403, "ROLE_REQUIRED", "Porter or admin access is required.");
  if (!request.nextUrl.searchParams.has("data")) {
    const response = NextResponse.redirect(new URL(`/admin/content-preview?token=${encodeURIComponent(token)}`, request.url));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }
  const [content, subject, unit] = await db.getAll(
    db.doc(plainContentPath(target.contentType, target)),
    db.doc(`subjects/${target.subjectSlug}`),
    db.doc(`subjects/${target.subjectSlug}/units/${target.unitId}`),
  );
  if (!content?.exists) return jsonError(404, "CONTENT_NOT_FOUND", "Content not found.");
  return NextResponse.json(formatPlainContentResponse({
    contentType: target.contentType, destination: target,
    docData: content.data()!, contentVersion: content.updateTime?.toDate().toISOString() ?? null,
    subjectData: subject?.data(), unitData: unit?.data(),
  }), { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
