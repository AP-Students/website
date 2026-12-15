import { createHash, randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { authenticate, jsonError, requireScopedCourse } from "@/lib/mcpApi";
import { getAdminStorage } from "@/lib/mcpAdmin";
import { isValidDocumentId } from "@/lib/plainContent";

const MAX_ASSET_BYTES = 5 * 1024 * 1024;

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function signatureMatches(type: string, bytes: Uint8Array): boolean {
  if (type === "image/png") {
    const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
    return (
      bytes.length >= 8 &&
      pngSig.every((expected, index) => bytes[index] === expected)
    );
  }
  if (type === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (type === "image/gif") {
    if (bytes.length < 6) return false;
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    return header === "GIF87a" || header === "GIF89a";
  }
  if (type === "image/webp") {
    if (bytes.length < 12) return false;
    const decoder = new TextDecoder();
    return (
      decoder.decode(bytes.subarray(0, 4)) === "RIFF" &&
      decoder.decode(bytes.subarray(8, 12)) === "WEBP"
    );
  }
  return false;
}

function buildFirebaseDownloadUrl(
  bucketName: string,
  storagePath: string,
  downloadToken: string,
): string {
  const emulatorHost =
    process.env.STORAGE_EMULATOR_HOST ??
    process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  const origin = emulatorHost
    ? emulatorHost.startsWith("http://") || emulatorHost.startsWith("https://")
      ? emulatorHost.replace(/\/+$/, "")
      : `http://${emulatorHost}`
    : "https://firebasestorage.googleapis.com";
  return `${origin}/v0/b/${encodeURIComponent(bucketName)}/o/${encodeURIComponent(storagePath)}?alt=media&token=${encodeURIComponent(downloadToken)}`;
}

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;

  const subjectSlug = request.nextUrl.searchParams.get("subjectSlug");
  if (subjectSlug !== null) {
    if (!isValidDocumentId(subjectSlug)) {
      return jsonError(
        422,
        "INVALID_DESTINATION",
        "subjectSlug must be a valid document ID.",
      );
    }
    const denied = requireScopedCourse(auth, subjectSlug);
    if (denied) return denied;
  } else {
    const allowed = auth.connection.allowedSubjectSlugs as unknown;
    if (Array.isArray(allowed) && allowed.length === 0) {
      return jsonError(
        403,
        "COURSE_SCOPE",
        "This connection is not authorized for any course.",
      );
    }
  }

  const contentType = (
    request.headers.get("content-type")?.split(";", 1)[0] ??
    "application/octet-stream"
  )
    .trim()
    .toLowerCase();
  const ext = MIME_TO_EXTENSION[contentType];
  if (!ext) {
    return jsonError(
      415,
      "UNSUPPORTED_IMAGE",
      "Only PNG, JPEG, WebP, and GIF images are accepted.",
    );
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return jsonError(422, "EMPTY_IMAGE", "The uploaded image is empty.");
  }
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return jsonError(
      413,
      "IMAGE_TOO_LARGE",
      "Images must be 5 MiB or smaller.",
    );
  }
  if (!signatureMatches(contentType, bytes)) {
    return jsonError(
      422,
      "INVALID_IMAGE",
      "The bytes do not match the declared image type.",
    );
  }

  const bucket = getAdminStorage().bucket();
  if (!bucket.name) {
    return jsonError(
      503,
      "STORAGE_UNAVAILABLE",
      "Firebase Storage bucket is not configured.",
    );
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const storagePath = `images/${randomUUID()}.${ext}`;
  const downloadToken = randomUUID();

  await bucket.file(storagePath).save(bytes, {
    resumable: false,
    metadata: {
      contentType,
      cacheControl: "public, max-age=31536000",
      metadata: {
        firebaseStorageDownloadTokens: downloadToken,
      },
    },
  });

  const url = buildFirebaseDownloadUrl(bucket.name, storagePath, downloadToken);

  return NextResponse.json(
    {
      url,
      storagePath,
      contentType,
      sha256,
      size: bytes.byteLength,
    },
    { status: 201, headers: { "Cache-Control": "private, no-store" } },
  );
}
