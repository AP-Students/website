"use client";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  McpContentPreview,
  ArticleQuestionReview,
  McpPreviewBoundary,
} from "@/components/admin/McpContentPreview";
import { qualityDiagnostics, type QualityDiagnostic } from "@/lib/mcpQuality";

type Revision = {
  revisionId: string;
  revisionHash?: string;
  reviewedArtifactHash?: string;
  contentType: string;
  content: unknown;
  metadata: { title: string };
  state: string;
  sourceMap?: unknown[];
  resolutions?: unknown[];
  assetBindings?: unknown[];
};
export default function McpImportPreviewPage() {
  const params = useParams<{ id: string }>();
  const importId = params?.id;
  const search = useSearchParams();
  const requestedRevision = search?.get("revisionId");
  const [revision, setRevision] = useState<Revision | null>(null);
  const [message, setMessage] = useState("Loading draft…");
  const [diagnostics, setDiagnostics] = useState<QualityDiagnostic[]>([]);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [json, setJson] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!importId) {
      setMessage("Draft could not be loaded.");
      return;
    }
    try {
      const headers: HeadersInit = auth.currentUser
        ? { Authorization: `Bearer ${await auth.currentUser.getIdToken()}` }
        : {};
      let id = requestedRevision;
      if (!id) {
        const response = await fetch(`/api/mcp/v1/imports/${importId}`, {
          headers,
        });
        const body = (await response.json()) as {
          import?: { latestRevisionId?: string };
          error?: { message: string };
        };
        if (!response.ok)
          throw new Error(body.error?.message ?? "Draft could not be loaded.");
        id = body.import?.latestRevisionId ?? importId;
      }
      if (auth.currentUser)
        await fetch(`/api/mcp/v1/revisions/${id}/preview-session`, {
          method: "POST",
          headers,
        });
      const response = await fetch(`/api/mcp/v1/revisions/${id}`, { headers });
      const body = (await response.json()) as {
        revision: Revision;
        diagnostics: QualityDiagnostic[];
        error?: { message: string };
      };
      if (!response.ok)
        throw new Error(
          body.error?.message ?? "Sign in to preview this private draft.",
        );
      setReady(false);
      setRevision(body.revision);
      setJson(JSON.stringify(body.revision.content, null, 2));
      setDraftTitle(body.revision.metadata.title);
      setDiagnostics(body.diagnostics ?? []);
      setMessage("");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Draft could not be loaded.",
      );
    }
  }, [importId, requestedRevision]);
  useEffect(
    () =>
      onAuthStateChanged(auth, () => {
        void load();
      }),
    [load],
  );
  useEffect(() => {
    if (!revision) return;
    const timer = window.setTimeout(() => {
      const failures = Array.from(
        document.querySelectorAll("[data-mcp-preview] .katex-error"),
      ).map((el) => ({
        code: "KATEX_RENDER_ERROR",
        severity: "warning" as const,
        category: "quality" as const,
        targetPointer:
          el.closest("[data-mcp-field]")?.getAttribute("data-mcp-field") ?? "/",
        message:
          el.getAttribute("title") ?? "Math failed in the website renderer.",
      }));
      setDiagnostics((current) => [
        ...current.filter((d) => d.code !== "KATEX_RENDER_ERROR"),
        ...failures,
      ]);
      setReady(true);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [revision]);
  async function mutate(publish: boolean) {
    if (!revision || !auth.currentUser || !importId) return;
    setBusy(true);
    try {
      const content: unknown = publish ? revision.content : JSON.parse(json);
      const editHash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              JSON.stringify({ json, title: draftTitle }),
            ),
          ),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      const response = await fetch(
        publish
          ? `/api/mcp/v1/revisions/${revision.revisionId}/publish`
          : `/api/mcp/v1/imports/${importId}/revisions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${await auth.currentUser.getIdToken()}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `${publish ? "publish" : "edit"}-${revision.revisionId}-${publish ? revision.revisionHash : editHash}`,
          },
          body: JSON.stringify(
            publish
              ? {
                  expectedRevisionHash:
                    revision.revisionHash ?? revision.reviewedArtifactHash,
                }
              : {
                  content,
                  expectedRevisionId: revision.revisionId,
                  metadata: { ...revision.metadata, title: draftTitle },
                  assetBindings: revision.assetBindings,
                  sourceMap: revision.sourceMap,
                  resolutions: revision.resolutions,
                  diagnostics: qualityDiagnostics(content),
                },
          ),
        },
      );
      const body = (await response.json()) as {
        error?: { message: string };
        previewUrl?: string;
        publicUrl?: string;
      };
      if (!response.ok)
        throw new Error(body.error?.message ?? "The action failed.");
      if (body.previewUrl) {
        window.location.assign(body.previewUrl);
        return;
      }
      setRevision({ ...revision, state: "published" });
      setMessage(
        body.publicUrl ? `Published: ${body.publicUrl}` : "Published.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The action failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-5 md:p-10">
      <a href="/admin">← Admin dashboard</a>
      <h1 className="text-3xl font-bold">
        {revision?.metadata.title ?? "Private draft"}
      </h1>
      {message && <p role="status">{message}</p>}
      {!revision && <button onClick={() => void load()}>Retry</button>}
      {revision && (
        <>
          <div className="flex flex-wrap gap-3">
            <span>{revision.state}</span>
            {auth.currentUser && (
              <>
                <button
                  className="rounded border px-4 py-2"
                  onClick={() => setEditing(!editing)}
                >
                  Edit JSON
                </button>
                <button
                  className="rounded bg-orange-500 px-4 py-2 text-black"
                  disabled={busy || revision.state === "published"}
                  onClick={() => void mutate(true)}
                >
                  Publish this revision
                </button>
              </>
            )}
          </div>
          {diagnostics.length > 0 && (
            <details>
              <summary>{diagnostics.length} review findings</summary>
              <ul className="list-disc space-y-2 pl-5">
                {diagnostics.map((d, i) => (
                  <li key={i}>
                    {d.code}: {d.message} <code>{d.targetPointer}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {editing && (
            <div className="space-y-3">
              <label className="block">
                Title
                <input
                  className="mt-1 w-full rounded border p-2"
                  value={draftTitle}
                  onChange={(event) => setDraftTitle(event.target.value)}
                />
              </label>
              <textarea
                aria-label="Draft JSON"
                value={json}
                onChange={(event) => setJson(event.target.value)}
                className="h-96 w-full rounded border p-3 font-mono text-sm"
              />
              <button disabled={busy} onClick={() => void mutate(false)}>
                Save new private revision
              </button>
            </div>
          )}
          <div
            data-mcp-preview
            data-preview-ready={ready ? "true" : "false"}
            data-revision-id={revision.revisionId}
            className="min-w-0 space-y-8"
          >
            <McpPreviewBoundary key={revision.revisionId}>
              <McpContentPreview
                key={revision.revisionId}
                contentType={revision.contentType}
                content={revision.content}
              />
              {revision.contentType === "chapter" && (
                <ArticleQuestionReview content={revision.content} />
              )}
            </McpPreviewBoundary>
          </div>
          <pre hidden data-mcp-diagnostics>
            {JSON.stringify(diagnostics)}
          </pre>
        </>
      )}
    </main>
  );
}
