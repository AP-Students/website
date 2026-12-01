import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { requireUser } from "@/lib/server/activityRequest";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  commitAnalyticsDocuments,
  digest,
  loadSource,
  parseSource,
  sourceKey,
} from "@/lib/analytics/server";
import type { FRQTemplate } from "@/types/frq";

/** Register trusted published versions when a learner opens the source. No attempt is counted. */
export async function POST(request: Request) {
  const user = await requireUser(request);
  if ("error" in user) return user.error;
  try {
    const source = parseSource(await request.json());
    const db = getAdminDb();
    if ((await db.doc(`users/${user.uid}`).get()).data()?.access === "banned")
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    // Establish the collection boundary before students submit, so even the
    // first submission may be delivered later after an offline interruption.
    const config = db.doc("analyticsConfig/collection");
    await db.runTransaction(async (tx) => {
      if (!(await tx.get(config)).exists)
        tx.create(config, { startedAt: Timestamp.now() });
    });
    const loaded = await loadSource(source);
    if (loaded.questions.length > 500)
      throw new Error("Source has too many questions");
    const root = `analyticsSources/${sourceKey(source)}`;
    const writes = [
      {
        path: root,
        data: { source, label: loaded.label } as Record<string, unknown>,
      },
      ...loaded.questions.map((q) => ({
        path: `${root}/versions/${digest([q.id, q.version])}`,
        data: { ...q } as Record<string, unknown>,
      })),
    ];
    const templateVersion = digest(
      loaded.questions.map((q) => [q.id, q.version]),
    );
    if (source.kind === "article") {
      for (const block of new Set(
        loaded.questions.map((q) => q.id.split(":")[0]),
      )) {
        const questions = loaded.questions.filter(
          (q) => q.id.split(":")[0] === block,
        );
        writes.push({
          path: `${root}/manifests/${digest(questions.map((q) => [q.id, q.version]))}`,
          data: { questions },
        });
      }
    } else
      writes.push({
        path: `${root}/manifests/${templateVersion}`,
        data: { questions: loaded.questions },
      });
    if (loaded.template)
      writes.push({
        path: `${root}/templates/${templateVersion}`,
        data: {
          template: JSON.parse(JSON.stringify(loaded.template)) as FRQTemplate,
          questions: loaded.questions,
        },
      });
    await commitAnalyticsDocuments(writes);
    return NextResponse.json({ prepared: true });
  } catch (error) {
    console.error("Unable to register analytics versions", error);
    return NextResponse.json(
      { error: "Unable to register published question versions" },
      { status: 503 },
    );
  }
}
