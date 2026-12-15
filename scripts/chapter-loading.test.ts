import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as articleBlocks from "../src/lib/articleBlocks.ts";

function loadModule(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, unknown> = {};
  runInNewContext(output, {
    exports, console, ...globals,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

for (const id of ["legacy", "legacy-part", "12345678-1234-4321-8765-123456789abc"]) {
  void test(`public chapter loading preserves the complete document ID: ${id}`, async () => {
    const expectedPath = `/documents/subjects/course/units/u1/chapters/${id}`;
    const requests: string[] = [];
    const module = loadModule("../src/lib/sitemap-data.ts", {
      "@/lib/firebase-routing": { documentsBase: "http://localhost/documents", localFirebase: true },
      "@/env.js": { env: { NEXT_PUBLIC_FIREBASE_API_KEY: "test-key" } },
      "@/lib/articleBlocks": articleBlocks,
    }, {
      fetch: async (url: string) => {
        requests.push(new URL(url).pathname);
        return new Response(JSON.stringify({ fields: {
          title: { stringValue: "Saved chapter" },
          data: { mapValue: { fields: { blocks: { arrayValue: { values: [] } } } } },
        } }), { status: new URL(url).pathname === expectedPath ? 200 : 404 });
      },
    });
    const read = module.getChapterContent as (subject: string, unit: string, id: string) => Promise<{ title: string } | null>;
    const chapter = await read("course", "unit-1-u1", id);
    assert.equal(chapter?.title, "Saved chapter");
    assert.deepEqual(requests, [expectedPath]);
  });
}

void test("client chapter fallback loads a UUID document instead of reporting unavailable", async () => {
  const id = "12345678-1234-4321-8765-123456789abc";
  const expectedPath = `subjects/course/units/u1/chapters/${id}`;
  const requests: string[] = [];
  const state: unknown[] = [];
  const effects: Array<() => void> = [];
  const saved = { title: "Saved chapter", data: { time: 1, version: "2.30.2", blocks: [] } };
  const module = loadModule("../src/app/subject/[slug]/(sidebar)/[unit]/chapter/[id]/[title]/useFetchAndCache.tsx", {
    react: {
      useState: (initial: unknown) => { const i = state.push(initial) - 1; return [initial, (value: unknown) => { state[i] = value; }]; },
      useEffect: (effect: () => void) => effects.push(effect),
    },
    idb: { openDB: async () => ({ get: async () => undefined, put: async () => undefined }) },
    "firebase/firestore": {
      doc: (_db: unknown, ...parts: string[]) => parts.join("/"),
      getDoc: async (path: string) => {
        requests.push(path);
        return { exists: () => path === "subjects/course" || path === expectedPath, data: () => path === expectedPath ? saved : { units: [] } };
      },
    },
    "@/lib/firebase": { db: {} },
    "@/components/article-creator/FetchArticleFunctions": { getKey: () => "cache-key", revertTableObjectToArray: () => undefined },
  });
  (module.useFetchAndCache as (params: unknown) => unknown)({ slug: "course", unit: "unit-1-u1", id });
  effects.forEach((effect) => effect());
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(state[3], null, "no unavailable error");
  assert.equal((state[1] as { title?: string } | null)?.title, "Saved chapter");
  assert.equal(state[2], false, "loading finished");
  assert.ok(requests.includes(expectedPath));
});
