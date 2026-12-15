import { NextResponse } from "next/server";
import { qualityContract } from "@/lib/mcpQuality";
import { mcpRendererVersion } from "@/lib/mcpRendererVersion";
export function GET() {
  return NextResponse.json({
    apiVersion: "fivehive-content/1",
    qualityVersion: qualityContract.version,
    contentTypes: ["chapter", "test", "frq"],
    contentPreview: true,
    qualityPolicy: "advisory",
    publication: "dashboard-only",
    rendererVersion: mcpRendererVersion(),
  });
}
