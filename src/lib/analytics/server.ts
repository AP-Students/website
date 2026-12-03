import { createHash } from "node:crypto";
import { FieldPath, type Query } from "firebase-admin/firestore";
import { getAdminDb } from "../firebase-admin";
import {
  normalizeFrqTemplate,
  getStudentFacingQuestions,
} from "../frq/template";
import {
  canonical,
  frqVersionContent,
  mcqVersionContent,
  mcqSnapshot,
  withQuestionIds,
  type AnalyticsSource,
  type SourceSnapshot,
  type QuestionSnapshot,
} from "./model";
import type { QuestionFormat } from "@/types/questions";

export const digest = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex");
export const sourceKey = (s: AnalyticsSource) =>
  digest([s.kind, s.subject, s.unitId, s.id]);
export const sourcePath = (s: AnalyticsSource) =>
  `subjects/${s.subject}/units/${s.unitId}/${s.kind === "article" ? "chapters" : s.kind === "frq" ? "frqs" : "tests"}/${s.id}`;
export function parseSource(v: unknown): AnalyticsSource {
  const s = v as AnalyticsSource | null;
  if (
    !s ||
    !["mcq", "article", "frq"].includes(s.kind) ||
    [s.subject, s.unitId, s.id].some(
      (x) =>
        typeof x !== "string" || !x.trim() || x.length > 200 || x.includes("/"),
    )
  )
    throw new Error("Invalid source");
  return { kind: s.kind, subject: s.subject, unitId: s.unitId, id: s.id };
}

export async function commitAnalyticsDocuments(
  writes: { path: string; data: Record<string, unknown> }[],
) {
  const db = getAdminDb();
  for (let i = 0; i < writes.length; i += 250) {
    const batch = db.batch();
    for (const write of writes.slice(i, i + 250))
      batch.set(db.doc(write.path), write.data, { merge: true });
    await batch.commit();
  }
}
export const persistVersions = (
  source: AnalyticsSource,
  questions: QuestionSnapshot[],
) =>
  commitAnalyticsDocuments(
    questions.map((q) => ({
      path: `analyticsSources/${sourceKey(source)}/versions/${digest([q.id, q.version])}`,
      data: { ...q },
    })),
  );
export type LoadedSource = SourceSnapshot & {
  rawQuestions: Map<string, QuestionFormat>;
  template: ReturnType<typeof normalizeFrqTemplate> | null;
};
export function snapshotSource(
  source: AnalyticsSource,
  data: Record<string, unknown>,
): LoadedSource {
  const questions: QuestionSnapshot[] = [];
  const rawQuestions = new Map<string, QuestionFormat>();
  const add = (raw: QuestionFormat[], prefix = "", blockNumber = 0) =>
    withQuestionIds(raw).forEach((q, i) => {
      const id = `${prefix}${q.analyticsId!}`;
      questions.push({
        ...mcqSnapshot(
          q,
          id,
          digest(mcqVersionContent(q)),
          `${blockNumber ? `Block ${blockNumber} · ` : ""}Question ${i + 1}`,
        ),
        order: questions.length + 1,
      });
      rawQuestions.set(id, q);
    });
  let template: LoadedSource["template"] = null;
  if (source.kind === "article") {
    const content = data.data as
      | {
          blocks?: {
            type: string;
            data: { instanceId: string; questions: QuestionFormat[] };
          }[];
        }
      | undefined;
    let blockNumber = 0;
    for (const block of content?.blocks ?? [])
      if (
        block.type === "questionsAddCard" &&
        Array.isArray(block.data?.questions)
      )
        add(block.data.questions, `${block.data.instanceId}:`, ++blockNumber);
  } else if (source.kind === "mcq")
    add(
      Array.isArray(data.questions) ? (data.questions as QuestionFormat[]) : [],
    );
  else {
    template = normalizeFrqTemplate(data, {
      id: source.id,
      subject: source.subject,
      unitId: source.unitId,
    });
    for (const [i, q] of getStudentFacingQuestions(template).entries()) {
      const rubric = q.parts.map((p) => ({
        partId: p.id,
        title: p.title,
        promptInput: { value: p.prompt ?? "", files: p.promptFiles ?? [] },
        criteria: (p.criteria ?? []).map((c) => ({
          id: c.id,
          points: c.points,
          descriptionInput: {
            value: c.description,
            files: c.descriptionFiles ?? [],
          },
        })),
      }));
      questions.push({
        id: q.id,
        order: i + 1,
        version: digest(frqVersionContent(template, q)),
        label: `Question ${i + 1}`,
        prompt: [q.stimulus, ...q.parts.map((p) => p.prompt)]
          .filter(Boolean)
          .join("\n"),
        promptInput: { value: q.stimulus ?? "", files: q.stimulusFiles ?? [] },
        contentInput: {
          value: template.directions,
          files: template.directionsFiles ?? [],
        },
        type: "frq",
        options: [],
        gradable: false,
        rubric,
        maximum: rubric.reduce(
          (n, p) => n + p.criteria.reduce((s, c) => s + c.points, 0),
          0,
        ),
      });
    }
    template = { ...template, questions: getStudentFacingQuestions(template) };
  }
  return {
    source,
    label: String(data.name ?? data.title ?? source.id),
    questions,
    rawQuestions,
    template,
  };
}
export async function loadSource(source: AnalyticsSource) {
  const doc = await getAdminDb().doc(sourcePath(source)).get();
  if (!doc.exists || doc.data()?.isPublic !== true)
    throw new Error("Source is not published");
  return snapshotSource(source, doc.data()!);
}

/** Page through complete input, failing explicitly rather than reporting truncated statistics. */
export async function readAll(query: Query, maximum = 50_000) {
  const docs = [];
  let cursor;
  for (;;) {
    let page = query.orderBy(FieldPath.documentId()).limit(500);
    if (cursor) page = page.startAfter(cursor);
    const result = await page.get();
    docs.push(...result.docs);
    if (docs.length > maximum)
      throw new Error(
        "Analytics query is too large; narrow the source or configure summaries",
      );
    if (result.size < 500) return docs;
    cursor = result.docs[result.docs.length - 1]!;
  }
}
export async function catalog() {
  const db = getAdminDb();
  const results: {
    key: string;
    source: AnalyticsSource;
    label: string;
    published: boolean;
  }[] = [];
  const seen = new Set<string>();
  // Subject metadata already lists the curriculum. Avoid loading every question
  // document just to populate a dropdown; the selected source is loaded separately.
  type Entry = {
    id: string;
    name?: string;
    title?: string;
    isPublic?: boolean;
  };
  type Unit = {
    id: string;
    title?: string;
    tests?: Entry[];
    chapters?: Entry[];
    frqs?: Entry[];
    test?: boolean;
    testId?: string;
  };
  for (const subject of await readAll(db.collection("subjects"), 500)) {
    const units = subject.data().units as Unit[] | undefined;
    for (const unit of Array.isArray(units) ? units : []) {
      if (typeof unit.id !== "string" || unit.id.includes("/")) continue;
      // An explicit modern list supersedes legacy single-test metadata,
      // including an empty list after its final set has been removed.
      const tests = Array.isArray(unit.tests)
        ? unit.tests
        : unit.test && unit.testId
          ? [{ id: unit.testId, name: "Unit Test" }]
          : [];
      const groups: [AnalyticsSource["kind"], Entry[]][] = [
        ["mcq", tests],
        ["article", unit.chapters ?? []],
        ["frq", unit.frqs ?? []],
      ];
      for (const [kind, entries] of groups)
        for (const entry of entries) {
          if (
            typeof entry.id !== "string" ||
            !entry.id ||
            entry.id.includes("/")
          )
            continue;
          const source = {
            kind,
            subject: subject.id,
            unitId: unit.id,
            id: entry.id,
          };
          const key = sourceKey(source);
          if (seen.has(key)) continue;
          seen.add(key);
          results.push({
            key,
            source,
            label: `${subject.id} · ${unit.title ?? unit.id} · ${entry.name ?? entry.title ?? entry.id}`,
            published: entry.isPublic !== false,
          });
        }
    }
  }
  return results;
}
