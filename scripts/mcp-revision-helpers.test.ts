import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareRevision, revisionInputError, revisionHash } from "../src/lib/mcpRevision.ts";
import { restoreChapterTables } from "../src/lib/chapter-tables.ts";
import { managedImportUrl } from "../src/lib/managedImport.ts";
import { mcpRendererVersion } from "../src/lib/mcpRendererVersion.ts";

test("imports and updates share input validation without requiring metadata on a content-only update", () => {
  assert.equal(revisionInputError({ content: {} }), null);
  assert.equal(revisionInputError({ content: {} }, true)?.code, "TITLE_REQUIRED");
  for (const field of ["sourceMap", "resolutions", "assetBindings", "diagnostics"])
    assert.equal(revisionInputError({ [field]: {} })?.message, `${field} must be an array.`);
  assert.equal(revisionInputError({ metadata: { chapterTitle: "Legacy title" } }, true), null);
  assert.equal(revisionInputError({ metadata: null })?.code, "TITLE_REQUIRED");
});

test("revision preparation binds assets, replaces stale findings and hashes uncompressed tables", () => {
  const content = { blocks: [{ type: "table", data: { content: [["A", "B"]] } }, { type: "image", data: { file: { url: "/api/mcp/v1/assets/a?revisionId=old" } } }] };
  const record = { content, contentType: "chapter", diagnostics: [{ code: "HTML_IN_MATH" }, { code: "SOURCE_NOTE" }] };
  const prepared = prepareRevision(record, "new");
  const restored = restoreChapterTables(prepared.content);
  assert.deepEqual(prepared.diagnostics, [{ code: "SOURCE_NOTE" }]);
  assert.ok(JSON.stringify(restored).includes("revisionId=new"));
  const { revisionHash: hash, ...stored } = prepared;
  assert.equal(hash, revisionHash({ ...stored, content: restored }));
  assert.ok(JSON.stringify(content).includes("revisionId=old"));
});

test("managed content redirects share one encoded import URL", () => {
  assert.equal(managedImportUrl({ revisionManaged: true, mcpImportId: "abc" }), "/admin/imports/abc");
  assert.equal(managedImportUrl({ revisionManaged: true, mcpImportId: "a/b?c" }), "/admin/imports/a%2Fb%3Fc");
  assert.equal(managedImportUrl({ mcpImportId: "abc" }), null);
  assert.equal(managedImportUrl(null), null);
});

test("renderer identity uses build identity or a cached source fingerprint", () => {
  const old = { ...process.env };
  try {
    Object.assign(process.env, { NODE_ENV: "production" });
    process.env.FIVEHIVE_BUILD_ID = "test-build";
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    assert.equal(mcpRendererVersion(), "test-build");
    delete process.env.FIVEHIVE_BUILD_ID;
    const version = mcpRendererVersion();
    assert.match(version!, /^[a-f0-9]{64}$/);
    assert.equal(mcpRendererVersion(), version);
  } finally { process.env = old; }
});
