import type { NextRequest } from "next/server";
import { createPreviewSession } from "@/lib/mcpPreview";
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  return createPreviewSession(request, params.id);
}
