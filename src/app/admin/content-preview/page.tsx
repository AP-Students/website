"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { McpContentPreview, ArticleQuestionReview, McpPreviewBoundary } from "@/components/admin/McpContentPreview";
import type { PlainContentResponse } from "@/lib/plainContent";

// Tool-only renderer inspection. Editors and publication use the course dashboard.
function ContentPreview() {
  const token = useSearchParams()?.get("token") ?? "";
  const [saved, setSaved] = useState<PlainContentResponse | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setSaved(null);
    setError("");
    void fetch(`/api/mcp/v1/content/preview?data=1&token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Preview is unavailable or expired.");
        const data = await response.json() as PlainContentResponse;
        if (active) setSaved(data);
      }).catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Preview unavailable.");
      });
    return () => { active = false; };
  }, [token]);
  if (!saved) return <p role="status">{error || "Loading…"}</p>;
  return <main className="mx-auto w-full max-w-6xl space-y-6 p-5"
    data-mcp-preview data-preview-ready="true" data-content-id={saved.contentId}>
    <McpPreviewBoundary>
      <McpContentPreview contentType={saved.contentType} content={saved.content} />
      {saved.contentType === "chapter" && <ArticleQuestionReview content={saved.content} />}
    </McpPreviewBoundary>
    <pre hidden data-mcp-diagnostics>[]</pre>
  </main>;
}

export default function ContentPreviewPage() {
  return <Suspense fallback={<p role="status">Loading…</p>}><ContentPreview /></Suspense>;
}
