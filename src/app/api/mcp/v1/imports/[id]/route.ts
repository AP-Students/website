import { type NextRequest, NextResponse } from "next/server";
import { authenticate, jsonError, requireScopedCourse } from "@/lib/mcpApi";
import { getAdminDb } from "@/lib/mcpAdmin";
import { restoreChapterTables } from "@/lib/chapter-tables";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authenticate(request); if (auth instanceof NextResponse) return auth;
  const snap = await getAdminDb().doc(`mcpImports/${params.id}`).get(); const data = snap.data();
  if (!snap.exists || !data || data.ownerUid !== auth.uid) return jsonError(404, "IMPORT_NOT_FOUND", "Import not found.");
  const destination = data.destination as { subjectSlug?: string; unitId?: string; contentId?: string; mode?: string } | undefined;
  const denied = requireScopedCourse(auth, destination?.subjectSlug ?? "");
  if (denied) return denied;
  return NextResponse.json({ import: { ...data, content: restoreChapterTables<unknown>(data.content), id: params.id, editorUrl: null, previewUrl: `/admin/imports/${params.id}?revisionId=${data.latestRevisionId ?? params.id}` } }, { headers: { "Cache-Control": "private, no-store" } });
}
