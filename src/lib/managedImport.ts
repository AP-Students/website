export function managedImportUrl(content: unknown): string | null {
  if (!content || typeof content !== "object") return null;
  const value = content as { revisionManaged?: unknown; mcpImportId?: unknown };
  return value.revisionManaged && typeof value.mcpImportId === "string" && value.mcpImportId
    ? `/admin/imports/${encodeURIComponent(value.mcpImportId)}` : null;
}

/** Return true when an immutable imported item is handed to its revision UI. */
export function redirectManagedImport(content: unknown, replace = false): boolean {
  const url = managedImportUrl(content);
  if (!url) return false;
  if (replace) window.location.replace(url);
  else window.location.assign(url);
  return true;
}
