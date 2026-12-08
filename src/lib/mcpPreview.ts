import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import {
  authenticate,
  hashSecret,
  jsonError,
  requireScopedCourse,
} from "./mcpApi";
import { getAdminDb } from "./mcpAdmin";

export const previewCookie = (revisionId: string) => `fh-preview-${revisionId}`;

export async function previewAuth(
  request: NextRequest,
  revisionId: string,
  ownerUid: string,
  subjectSlug: string,
  allowAdmin = false,
) {
  if (request.headers.has("authorization")) {
    const auth = await authenticate(request);
    if (auth instanceof NextResponse) return auth;
    if (auth.uid !== ownerUid && !(allowAdmin && auth.access === "admin"))
      return jsonError(404, "REVISION_NOT_FOUND", "Revision not found.");
    return requireScopedCourse(auth, subjectSlug);
  }
  const token = request.cookies.get(previewCookie(revisionId))?.value;
  if (!token)
    return jsonError(
      401,
      "PREVIEW_AUTH_REQUIRED",
      "Sign in to review this private revision.",
    );
  const session = (
    await getAdminDb()
      .doc(`mcpPreviewSessions/${hashSecret(token)}`)
      .get()
  ).data();
  if (
    !session ||
    session.revisionId !== revisionId ||
    session.ownerUid !== ownerUid ||
    session.expiresAt <= Date.now()
  )
    return jsonError(
      401,
      "PREVIEW_EXPIRED",
      "Preview session expired. Open a new preview session.",
    );
  const user = (await getAdminDb().doc(`users/${ownerUid}`).get()).data();
  if (
    !user ||
    user.banned ||
    !["member", "admin"].includes(String(user.access))
  )
    return jsonError(403, "ROLE_REQUIRED", "Preview access is unavailable.");
  if (session.connectionId) {
    const connection = (
      await getAdminDb().doc(`mcpConnections/${session.connectionId}`).get()
    ).data();
    const expiryValue: unknown = connection?.expiresAt;
    const expiry =
      typeof expiryValue === "number"
        ? expiryValue
        : expiryValue &&
            typeof expiryValue === "object" &&
            "toMillis" in expiryValue &&
            typeof expiryValue.toMillis === "function"
          ? Number(expiryValue.toMillis())
          : Date.parse(String(expiryValue));
    const allowed: unknown = connection?.allowedSubjectSlugs;
    if (
      !connection ||
      connection.uid !== ownerUid ||
      connection.revokedAt ||
      (Number.isFinite(expiry) && expiry <= Date.now()) ||
      (Array.isArray(allowed) && !allowed.includes(subjectSlug))
    )
      return jsonError(
        403,
        "CONNECTION_INVALID",
        "Preview connection is no longer available.",
      );
  }
  return null;
}

export async function createPreviewSession(
  request: NextRequest,
  revisionId: string,
) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const revision = (
    await getAdminDb().doc(`contentRevisions/${revisionId}`).get()
  ).data();
  if (!revision || revision.ownerUid !== auth.uid)
    return jsonError(404, "REVISION_NOT_FOUND", "Revision not found.");
  const destination = revision.destination as { subjectSlug: string };
  const denied = requireScopedCourse(auth, destination.subjectSlug);
  if (denied) return denied;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + 15 * 60_000;
  await getAdminDb()
    .doc(`mcpPreviewSessions/${hashSecret(token)}`)
    .set({
      ownerUid: auth.uid,
      revisionId,
      expiresAt,
      connectionId: request.headers.get("x-fivehive-connection-id"),
    });
  const response = NextResponse.json({
    revisionId,
    previewUrl: `/admin/imports/${revision.importId ?? revision.id ?? revisionId}?revisionId=${revisionId}`,
    expiresAt,
  });
  response.cookies.set(previewCookie(revisionId), token, {
    httpOnly: true,
    sameSite: "strict",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 900,
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
