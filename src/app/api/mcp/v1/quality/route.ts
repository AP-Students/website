import { type NextRequest, NextResponse } from "next/server";
import { authenticate } from "@/lib/mcpApi";
import { qualityContract } from "@/lib/mcpQuality";
import { renderDiagnostics } from "@/lib/mcpRenderDiagnostics";

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json()) as { content?: unknown };
  const diagnostics = renderDiagnostics(body.content);
  return NextResponse.json(
    {
      contractVersion: qualityContract.version,
      diagnostics,
      status: "checked",
      renderedPreview: "unverified",
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
