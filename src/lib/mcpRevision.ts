import { createHash } from "node:crypto";
import { storeChapterTables } from "./chapter-tables.ts";
import { qualityDiagnostics, retainedRevisionDiagnostics } from "./mcpQuality.ts";

export function revisionInputError(body: Record<string, unknown>, requireMetadata = false): { code: string; message: string } | null {
  for (const field of ["assetBindings", "sourceMap", "resolutions", "diagnostics"])
    if (body[field] !== undefined && !Array.isArray(body[field])) return { code: "INVALID_FIELDS", message: `${field} must be an array.` };
  if (requireMetadata || body.metadata !== undefined) {
    const metadata = body.metadata as { title?: unknown; chapterTitle?: unknown } | null;
    const title = metadata?.title ?? (requireMetadata ? metadata?.chapterTitle : undefined);
    if (typeof title !== "string" || !title.trim()) return { code: "TITLE_REQUIRED", message: "metadata.title is required." };
  }
  return null;
}

/** Both initial imports and updates hash the same canonical, bound payload. */
export function prepareRevision<T extends { content: unknown; contentType: unknown; diagnostics: unknown[] }>(record: T, revisionId: string) {
  const content = bindRevisionAssets(record.content, revisionId);
  const canonical = { ...record, content, diagnostics: [...retainedRevisionDiagnostics(record.diagnostics), ...qualityDiagnostics(content)] };
  return { ...canonical, content: record.contentType === "chapter" ? storeChapterTables(content) : content, revisionHash: revisionHash(canonical) };
}
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, stable(child)]),
    );
  return value;
}
export function revisionHash(value: unknown) {
  return (
    "sha256:" +
    createHash("sha256")
      .update(JSON.stringify(stable(value)))
      .digest("hex")
  );
}
export function revisionLinks(importId: string, revisionId: string) {
  return {
    importId,
    revisionId,
    previewUrl: `/admin/imports/${importId}?revisionId=${revisionId}`,
  };
}
export function bindRevisionAssets(
  content: unknown,
  revisionId: string,
): unknown {
  if (typeof content === "string")
    return content.replace(
      /(\/api\/mcp\/v1\/assets\/[^?\s"<>]+\?revisionId=)[A-Za-z0-9_-]+/g,
      `$1${revisionId}`,
    );
  if (Array.isArray(content))
    return content.map((item) => bindRevisionAssets(item, revisionId));
  if (content && typeof content === "object")
    return Object.fromEntries(
      Object.entries(content).map(([key, child]) => [
        key,
        bindRevisionAssets(child, revisionId),
      ]),
    );
  return content;
}
