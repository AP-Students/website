import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { publishedContentPath } from "../src/lib/mcpDestination.ts";

void test("previously published images survive normal editor saves without import markers", async () => {
  const url = "/api/mcp/v1/assets/figure?revisionId=old";
  const binding = { assetId: "figure", websiteAsset: { storagePath: "mcp-assets/owner/import/figure/png" } };
  const live = { isPublic: true, data: { blocks: [{ data: { file: { url } } }] } };
  const records: Record<string, object> = {
    "contentRevisions/old": { ownerUid: "owner", importId: "import", state: "published",
      contentType: "chapter", destination: { subjectSlug: "biology", unitId: "one", contentId: "chapter" },
      assetBindings: [binding] },
    "subjects/biology/units/one/chapters/chapter": live,
    "contentAssets/import_figure": { ownerUid: "owner", contentType: "image/png", path: binding.websiteAsset.storagePath },
  };
  let downloads = 0;
  class Reply extends Response {
    static json(data: unknown, init?: ResponseInit) { return new Reply(JSON.stringify(data), init); }
  }
  const jsonError = (status: number) => new Reply(null, { status });
  const dependencies: Record<string, unknown> = {
    "node:crypto": { createHash },
    "next/server": { NextResponse: Reply },
    "@/lib/mcpDestination": { publishedContentPath },
    "@/lib/mcpApi": {
      jsonError,
      authenticate: async (request: Request) => request.headers.has("authorization")
        ? { connection: {} } : jsonError(401),
      requireScopedCourse: () => null,
    },
    "@/lib/mcpAdmin": {
      getAdminDb: () => ({ doc: (path: string) => ({ get: async () => ({ data: () => records[path] }) }) }),
      getAdminStorage: () => ({ bucket: () => ({ file: () => ({
        download: async () => { downloads++; return [Buffer.from("legacy image")]; },
      }) }) }),
    },
  };
  const exports: { GET?: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response> } = {};
  const source = readFileSync(new URL("../src/app/api/mcp/v1/assets/[id]/route.ts", import.meta.url), "utf8");
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: (name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, URL, Buffer });
  const get = async (headers?: HeadersInit) => {
    const request = Object.assign(new Request("https://fivehive.org" + url, { headers }), {
      nextUrl: new URL("https://fivehive.org" + url),
    });
    return exports.GET!(request, { params: Promise.resolve({ id: "figure" }) });
  };
  const publicImage = await get();
  assert.equal(publicImage.status, 200);
  assert.equal(await publicImage.text(), "legacy image");
  const etag = publicImage.headers.get("etag")!;
  assert.equal((await get({ "If-None-Match": etag })).status, 304);
  live.isPublic = false;
  const before = downloads;
  assert.equal((await get({ "If-None-Match": etag })).status, 401);
  assert.equal(downloads, before);
  assert.equal((await get({ Authorization: "Bearer member" })).status, 200);
  live.isPublic = true;
  binding.websiteAsset.storagePath = "mcp-assets/another-owner/import/secret";
  assert.equal((await get()).status, 403);
  binding.websiteAsset.storagePath = "mcp-assets/owner/import/figure/png";
  live.data.blocks = [];
  assert.equal((await get()).status, 404);
});
