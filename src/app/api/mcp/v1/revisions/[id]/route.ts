import { type NextRequest, NextResponse } from "next/server";
import { jsonError } from "@/lib/mcpApi";
import { previewAuth } from "@/lib/mcpPreview";
import { renderDiagnostics } from "@/lib/mcpRenderDiagnostics";
import { getAdminDb } from "@/lib/mcpAdmin";
import { restoreChapterTables } from "@/lib/chapter-tables";
import { retainedRevisionDiagnostics } from "@/lib/mcpQuality";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const snap = await getAdminDb().doc(`contentRevisions/${params.id}`).get();
  const revision = snap.data();
  if (!snap.exists || !revision) return jsonError(404, "REVISION_NOT_FOUND", "Revision not found.");
  const destination = revision.destination as { subjectSlug: string };
  const denied = await previewAuth(request, params.id, String(revision.ownerUid), destination.subjectSlug);
  if (denied) return denied;
  const content = restoreChapterTables<unknown>(revision.content);
  const savedDiagnostics: unknown[] = Array.isArray(revision.diagnostics) ? revision.diagnostics : [];
  return NextResponse.json({ revision: { ...revision, content, revisionId: params.id }, diagnostics: [...retainedRevisionDiagnostics(savedDiagnostics), ...renderDiagnostics(content)] }, { headers: { "Cache-Control": "private, no-store" } });
}
