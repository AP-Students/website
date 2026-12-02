import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { requireUser } from "@/lib/server/activityRequest";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  canViewAnalytics,
  dateBounds,
  summarize,
  type AnalyticsAttempt,
  type Grade,
  type QuestionSnapshot,
} from "@/lib/analytics/model";
import {
  catalog,
  parseSource,
  readAll,
  snapshotSource,
  sourceKey,
  sourcePath,
} from "@/lib/analytics/server";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const caller = await requireUser(request);
  if ("error" in caller) return caller.error;
  try {
    const db = getAdminDb();
    const role: unknown = (await db.doc(`users/${caller.uid}`).get()).data()
      ?.access;
    if (!canViewAnalytics(role))
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    const params = new URL(request.url).searchParams;
    const config = (await db.doc("analyticsConfig/collection").get()).data();
    const startedAt =
      config?.startedAt instanceof Timestamp
        ? config.startedAt.toMillis()
        : null;
    if (!params.has("source")) {
      const sources = await catalog();
      const recorded = await readAll(db.collection("analyticsSources"), 10000);
      const seen = new Set(sources.map((s) => s.key));
      for (const d of recorded) {
        const source = parseSource(d.data().source as unknown);
        const key = sourceKey(source);
        if (!seen.has(key)) {
          seen.add(key);
          sources.push({
            key,
            source,
            label: String(d.data().label),
            published: false,
          });
        }
      }
      return NextResponse.json(
        { sources, startedAt },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    let filters: {
      source: ReturnType<typeof parseSource>;
      mode: "first" | "all";
      grading: "official" | "self";
      bounds: ReturnType<typeof dateBounds>;
    };
    try {
      const source = parseSource(JSON.parse(params.get("source")!));
      const mode = params.get("mode") ?? "first";
      const grading = params.get("grading") ?? "official";
      if (
        (mode !== "first" && mode !== "all") ||
        (grading !== "official" && grading !== "self")
      )
        throw new Error("Invalid filter");
      const bounds = dateBounds(
        params.get("from") ?? "",
        params.get("to") ?? "",
        params.get("zone") ?? "UTC",
      );
      filters = { source, mode, grading, bounds };
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Invalid filters" },
        { status: 400 },
      );
    }
    const { source, mode, grading, bounds } = filters;
    const key = sourceKey(source);
    const [doc, versionDocs, attemptDocs] = await Promise.all([
      db.doc(sourcePath(source)).get(),
      readAll(db.collection(`analyticsSources/${key}/versions`)),
      readAll(db.collection(`analyticsSources/${key}/attempts`)),
    ]);
    const current = doc.exists ? snapshotSource(source, doc.data()!) : null;
    const versions = versionDocs.map((d) => d.data() as QuestionSnapshot);
    for (const q of current?.questions ?? [])
      if (!versions.some((v) => v.id === q.id && v.version === q.version))
        versions.push(q);
    const version = params.get("version") ?? "current";
    const questions =
      version === "current"
        ? (current?.questions ?? [])
        : version === "all"
          ? versions
          : versions.filter((q) => q.version === version);
    const attempts = attemptDocs.map((d) => {
      const record = d.data() as Omit<AnalyticsAttempt, "submittedAt"> & {
        submittedAt: Timestamp;
      };
      return {
        ...record,
        id: d.id,
        submittedAt: record.submittedAt.toMillis(),
      };
    });
    const grades: Record<string, Grade> = {};
    if (source.kind === "frq") {
      const ids = [
        ...new Set(
          attempts
            .map((a) => a.submissionId)
            .filter((id): id is string => !!id),
        ),
      ];
      for (let i = 0; i < ids.length; i += 100) {
        const docs = await db.getAll(
          ...ids
            .slice(i, i + 100)
            .map((id) =>
              db.doc(
                `${grading === "self" ? "self-graded-frqs" : "graded-frqs"}/${id}`,
              ),
            ),
        );
        for (const d of docs) if (d.exists) grades[d.id] = d.data() as Grade;
      }
    }
    const result = summarize(questions, attempts, {
      mode,
      ...bounds,
      grades,
    });
    return NextResponse.json(
      {
        ...result,
        versions,
        label: current?.label ?? source.id,
        startedAt,
        updatedAt: Date.now(),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Analytics query failed", error);
    return NextResponse.json(
      { error: "Unable to load analytics" },
      { status: 503 },
    );
  }
}
