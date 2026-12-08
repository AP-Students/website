import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { restoreChapterTables, storeChapterTables } from "./chapter-tables.ts";

export type PlainContentType = "chapter" | "test" | "frq";

export type PlainContentDestination = {
  subjectSlug: string;
  unitId: string;
  contentId: string;
};

export type PlainContentMetadata = {
  title: string;
  author?: string;
  isPublic: boolean;
};

export type PlainContentResponse = {
  contentId: string;
  contentType: PlainContentType;
  destination: PlainContentDestination;
  editorUrl: string;
  previewUrl: string | null;
  contentVersion: string | null;
  content: unknown;
  metadata: PlainContentMetadata;
};

export type PlainPreviewTokenPayload = {
  subjectSlug: string;
  unitId: string;
  contentType: PlainContentType;
  contentId: string;
  uid: string;
  iat: number;
  exp: number;
};

export type VerifyPreviewTokenResult =
  | { ok: true; payload: PlainPreviewTokenPayload }
  | {
      ok: false;
      code: "PREVIEW_TOKEN_INVALID" | "PREVIEW_TOKEN_EXPIRED";
      message: string;
    };

export const PLAIN_PREVIEW_TTL_MS = 5 * 60_000;

export const MCP_REVISION_FIELDS = [
  "revisionManaged",
  "mcpImportId",
  "currentRevisionId",
] as const;

const PROTECTED_DOC_FIELDS = new Set<string>([
  ...MCP_REVISION_FIELDS,
  "id",
  "isPublic",
  "createdAt",
  "updatedAt",
]);

const TEST_CONTENT_ENVELOPE_FIELDS = new Set<string>([
  ...PROTECTED_DOC_FIELDS,
  "author",
  "title",
]);

const FRQ_CONTENT_ENVELOPE_FIELDS = new Set<string>([
  ...PROTECTED_DOC_FIELDS,
  "author",
  "subject",
  "unitId",
]);

const globalForSecret = globalThis as typeof globalThis & {
  __fivehivePlainPreviewSecret?: string;
};

function getPreviewSigningSecret(override?: string): string {
  if (override) {
    return createHash("sha256")
      .update(`fivehive-plain-preview:${override}`)
      .digest("hex");
  }
  const envSecret =
    process.env.MCP_PREVIEW_SECRET ??
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY ??
    process.env.FIREBASE_ADMIN_PRIVATE_KEY;
  if (envSecret) {
    return createHash("sha256")
      .update(`fivehive-plain-preview:${envSecret}`)
      .digest("hex");
  }
  globalForSecret.__fivehivePlainPreviewSecret ??=
    randomBytes(32).toString("hex");
  return globalForSecret.__fivehivePlainPreviewSecret;
}

export function isPlainContentType(value: unknown): value is PlainContentType {
  return value === "chapter" || value === "test" || value === "frq";
}

export function isValidDocumentId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !value.includes("/") &&
    value !== "." &&
    value !== ".."
  );
}

export function plainContentCollection(
  contentType: PlainContentType,
): "chapters" | "tests" | "frqs" {
  switch (contentType) {
    case "chapter":
      return "chapters";
    case "test":
      return "tests";
    case "frq":
      return "frqs";
  }
}

export function plainContentPath(
  contentType: PlainContentType,
  destination: PlainContentDestination,
): string {
  const collection = plainContentCollection(contentType);
  return `subjects/${destination.subjectSlug}/units/${destination.unitId}/${collection}/${destination.contentId}`;
}

export function plainEditorUrl(
  contentType: PlainContentType,
  destination: PlainContentDestination,
): string {
  return `/admin/subject/${encodeURIComponent(destination.subjectSlug)}/${encodeURIComponent(destination.unitId)}/${contentType}/${encodeURIComponent(destination.contentId)}`;
}

function slugifyChapterTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "view"
  );
}

export function plainPreviewUrl(
  contentType: PlainContentType,
  destination: PlainContentDestination,
  options: { units?: unknown[]; hasUnit0?: boolean; title?: string },
): string | null {
  const units = Array.isArray(options.units) ? options.units : [];
  const unitIndex = units.findIndex(
    (unit) =>
      unit &&
      typeof unit === "object" &&
      (unit as Record<string, unknown>).id === destination.unitId,
  );
  if (unitIndex < 0) return null;
  const displayUnit = unitIndex + (options.hasUnit0 ? 0 : 1);
  const base = `/subject/${encodeURIComponent(destination.subjectSlug)}/unit-${displayUnit}-${encodeURIComponent(destination.unitId)}/${contentType}/${encodeURIComponent(destination.contentId)}`;
  if (contentType === "chapter") {
    return `${base}/${slugifyChapterTitle(options.title ?? "view")}`;
  }
  return base;
}

export function stripMcpRevisionFields(
  record: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (
      key === "revisionManaged" ||
      key === "mcpImportId" ||
      key === "currentRevisionId"
    ) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item) as unknown) as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (child === undefined) continue;
      out[key] = stripUndefinedDeep(child);
    }
    return out as T;
  }
  return value;
}

function omitKeys(
  record: Record<string, unknown>,
  excluded: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (excluded.has(key)) continue;
    out[key] = value;
  }
  return out;
}

export function extractPlainContent(
  contentType: PlainContentType,
  docData: Record<string, unknown>,
): unknown {
  if (contentType === "chapter") {
    return docData.data !== undefined
      ? restoreChapterTables(docData.data)
      : null;
  }
  if (contentType === "test") {
    return omitKeys(docData, TEST_CONTENT_ENVELOPE_FIELDS);
  }
  return omitKeys(docData, FRQ_CONTENT_ENVELOPE_FIELDS);
}

export function findListingEntry(
  container: Record<string, unknown> | null | undefined,
  contentType: PlainContentType,
  contentId: string,
): Record<string, unknown> | null {
  if (!container || typeof container !== "object") return null;
  const field = plainContentCollection(contentType);
  const list = container[field];
  if (!Array.isArray(list)) return null;
  const found: unknown = list.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as Record<string, unknown>).id === contentId,
  );
  return found && typeof found === "object" && !Array.isArray(found)
    ? (found as Record<string, unknown>)
    : null;
}

export function extractPlainMetadata(
  contentType: PlainContentType,
  docData: Record<string, unknown>,
  listingEntry: Record<string, unknown> | null,
  fallbackId: string,
): PlainContentMetadata {
  const listingTitle =
    contentType === "test" ? listingEntry?.name : listingEntry?.title;
  const docTitle =
    contentType === "test"
      ? (docData.name ?? docData.title)
      : docData.title;
  const title =
    (typeof listingTitle === "string" && listingTitle.trim()
      ? listingTitle
      : undefined) ??
    (typeof docTitle === "string" && docTitle.trim() ? docTitle : undefined) ??
    fallbackId;

  const isPublic =
    typeof docData.isPublic === "boolean"
      ? docData.isPublic
      : listingEntry?.isPublic === true;

  return {
    title,
    ...(typeof docData.author === "string" ? { author: docData.author } : {}),
    isPublic,
  };
}

export function buildPlainDocument(params: {
  contentType: PlainContentType;
  destination: PlainContentDestination;
  metadata: { title: string; author?: string };
  content: Record<string, unknown>;
  isPublic: boolean;
  existingDoc?: Record<string, unknown> | null;
  nowValue: unknown;
}): Record<string, unknown> {
  const {
    contentType,
    destination,
    metadata,
    content,
    isPublic,
    existingDoc,
    nowValue,
  } = params;
  const base = existingDoc ? stripMcpRevisionFields(existingDoc) : {};
  const existingAuthor =
    typeof base.author === "string" ? base.author : undefined;
  const author = metadata.author ?? existingAuthor;
  const createdAt = base.createdAt ?? nowValue;

  if (contentType === "chapter") {
    return {
      ...base,
      id: destination.contentId,
      title: metadata.title,
      author: author ?? "",
      isPublic,
      data: storeChapterTables(stripUndefinedDeep(content)),
      createdAt,
      updatedAt: nowValue,
    };
  }

  if (contentType === "test") {
    const cleanContent = stripUndefinedDeep(
      omitKeys(content, TEST_CONTENT_ENVELOPE_FIELDS),
    );
    return {
      ...base,
      ...cleanContent,
      id: destination.contentId,
      name: metadata.title,
      title: metadata.title,
      ...(author !== undefined ? { author } : {}),
      isPublic,
      createdAt,
      updatedAt: nowValue,
    };
  }

  const cleanContent = stripUndefinedDeep(
    omitKeys(content, FRQ_CONTENT_ENVELOPE_FIELDS),
  );
  return {
    ...base,
    ...cleanContent,
    id: destination.contentId,
    subject: destination.subjectSlug,
    unitId: destination.unitId,
    title: metadata.title,
    ...(author !== undefined ? { author } : {}),
    isPublic,
    createdAt,
    updatedAt: nowValue,
  };
}

export function buildPlainListingEntry(params: {
  contentType: PlainContentType;
  contentId: string;
  title: string;
  isPublic: boolean;
  existingEntry?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const { contentType, contentId, title, isPublic, existingEntry } = params;
  const base = existingEntry ? stripMcpRevisionFields(existingEntry) : {};
  if (contentType === "test") {
    return {
      ...base,
      id: contentId,
      name: title,
      isPublic,
    };
  }
  return {
    ...base,
    id: contentId,
    title,
    isPublic,
  };
}

export function upsertPlainListing(
  items: unknown,
  entry: Record<string, unknown>,
  id: string,
): Record<string, unknown>[] {
  const list = Array.isArray(items) ? items : [];
  const index = list.findIndex(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as Record<string, unknown>).id === id,
  );
  const mapped = list.map((item, i) => {
    if (i === index) return entry;
    return item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  });
  return index < 0 ? [...mapped, entry] : mapped;
}

export function formatPlainContentResponse(params: {
  contentType: PlainContentType;
  destination: PlainContentDestination;
  docData: Record<string, unknown>;
  contentVersion: string | null;
  subjectData?: Record<string, unknown> | null;
  unitData?: Record<string, unknown> | null;
}): PlainContentResponse {
  const {
    contentType,
    destination,
    docData,
    contentVersion,
    subjectData,
    unitData,
  } = params;
  const units = Array.isArray(subjectData?.units) ? subjectData.units : [];
  const embeddedUnit = units.find(
    (unit) =>
      unit &&
      typeof unit === "object" &&
      (unit as Record<string, unknown>).id === destination.unitId,
  ) as Record<string, unknown> | undefined;

  const listingEntry =
    findListingEntry(unitData, contentType, destination.contentId) ??
    findListingEntry(embeddedUnit, contentType, destination.contentId);

  const metadata = extractPlainMetadata(
    contentType,
    docData,
    listingEntry,
    destination.contentId,
  );

  return {
    contentId: destination.contentId,
    contentType,
    destination,
    editorUrl: plainEditorUrl(contentType, destination),
    previewUrl: plainPreviewUrl(contentType, destination, {
      units,
      hasUnit0: subjectData?.hasUnit0 === true,
      title: metadata.title,
    }),
    contentVersion,
    content: extractPlainContent(contentType, docData),
    metadata,
  };
}

/**
 * Issue a short-lived (default 5 min), HMAC-SHA256 signed token for tool-only
 * Playwright preview at `/api/mcp/v1/content/preview?token=...`.
 * Stores no records in Firestore or Storage.
 */
export function issuePreviewToken(
  target: PlainContentDestination & {
    contentType: PlainContentType;
    uid: string;
  },
  options?: { now?: number; ttlMs?: number; secret?: string },
): { token: string; expiresAt: number; url: string } {
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? PLAIN_PREVIEW_TTL_MS;
  const expiresAt = now + ttlMs;
  const payload: PlainPreviewTokenPayload = {
    subjectSlug: target.subjectSlug,
    unitId: target.unitId,
    contentType: target.contentType,
    contentId: target.contentId,
    uid: target.uid,
    iat: now,
    exp: expiresAt,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const secret = getPreviewSigningSecret(options?.secret);
  const signature = createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
  const token = `${encodedPayload}.${signature}`;
  return {
    token,
    expiresAt,
    url: `/api/mcp/v1/content/preview?token=${encodeURIComponent(token)}`,
  };
}

/**
 * Verify a signed preview token issued by `issuePreviewToken`.
 * Validates HMAC-SHA256 signature in constant time, payload structure, and expiry.
 */
export function verifyPreviewToken(
  token: string,
  options?: { now?: number; secret?: string },
): VerifyPreviewTokenResult {
  if (typeof token !== "string" || !token) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token is required.",
    };
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token format is invalid.",
    };
  }
  const [encodedPayload, encodedSig] = parts;
  const secret = getPreviewSigningSecret(options?.secret);
  const expectedSig = createHmac("sha256", secret)
    .update(encodedPayload)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(encodedSig, "base64url");
  } catch {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token signature is invalid.",
    };
  }
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token signature is invalid.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    );
  } catch {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token payload is invalid.",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token payload is invalid.",
    };
  }
  const candidate = parsed as Record<string, unknown>;
  if (
    !isValidDocumentId(candidate.subjectSlug) ||
    !isValidDocumentId(candidate.unitId) ||
    !isValidDocumentId(candidate.contentId) ||
    !isPlainContentType(candidate.contentType) ||
    typeof candidate.uid !== "string" ||
    !candidate.uid ||
    typeof candidate.iat !== "number" ||
    !Number.isFinite(candidate.iat) ||
    typeof candidate.exp !== "number" ||
    !Number.isFinite(candidate.exp)
  ) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_INVALID",
      message: "Preview token claims are invalid.",
    };
  }

  const now = options?.now ?? Date.now();
  if (candidate.exp <= now) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_EXPIRED",
      message: "Preview token has expired.",
    };
  }

  return {
    ok: true,
    payload: {
      subjectSlug: candidate.subjectSlug,
      unitId: candidate.unitId,
      contentType: candidate.contentType,
      contentId: candidate.contentId,
      uid: candidate.uid,
      iat: candidate.iat,
      exp: candidate.exp,
    },
  };
}
