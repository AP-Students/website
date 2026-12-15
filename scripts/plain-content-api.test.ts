import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as plainContent from "../src/lib/plainContent.ts";
import { restoreChapterTables } from "../src/lib/chapter-tables.ts";

const nodeRequire = createRequire(import.meta.url);
const Ajv2020 = nodeRequire("ajv/dist/2020.js") as unknown;
const chapterSchema = JSON.parse(readFileSync(new URL("../src/lib/mcp-contract/chapter.schema.json", import.meta.url), "utf8")) as object;
const testSchema = JSON.parse(readFileSync(new URL("../src/lib/mcp-contract/test.schema.json", import.meta.url), "utf8")) as object;
const frqSchema = JSON.parse(readFileSync(new URL("../src/lib/mcp-contract/frq.schema.json", import.meta.url), "utf8")) as object;

const PNG_1X1 = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_BYTES = new Uint8Array(Buffer.from("GIF89a\x01\x00\x01\x00", "binary"));
const WEBP_BYTES = new Uint8Array(Buffer.from("RIFF\x10\x00\x00\x00WEBP", "binary"));

class FakeTimestamp {
  private readonly ms: number;
  constructor(ms: number) {
    this.ms = ms;
  }
  toDate() {
    return new Date(this.ms);
  }
  toMillis() {
    return this.ms;
  }
}

const SERVER_TIMESTAMP = { __serverTimestamp: true };

type StoredDoc = {
  data: Record<string, unknown>;
  updateTimeMs: number;
};

function createFakeDb(initial: Record<string, { data: Record<string, unknown>; updateTimeMs?: number }>) {
  const docs = new Map<string, StoredDoc>();
  let clock = 1_770_000_000_000;
  const cloneDoc = (value: unknown): unknown => {
    if (value instanceof FakeTimestamp) return new FakeTimestamp(value.toMillis());
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) return value.map(cloneDoc);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = cloneDoc(v);
      return out;
    }
    return value;
  };

  for (const [path, entry] of Object.entries(initial)) {
    docs.set(path, {
      data: cloneDoc(entry.data) as Record<string, unknown>,
      updateTimeMs: entry.updateTimeMs ?? clock,
    });
  }

  const resolveValues = (value: unknown, commitMs: number): unknown => {
    if (value && typeof value === "object" && "__serverTimestamp" in value) return new FakeTimestamp(commitMs);
    if (Array.isArray(value)) return value.map((item) => resolveValues(item, commitMs));
    if (value instanceof FakeTimestamp) return new FakeTimestamp(value.toMillis());
    if (value instanceof Date) return new Date(value.getTime());
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = resolveValues(v, commitMs);
      }
      return out;
    }
    return value;
  };

  const makeSnap = (path: string) => {
    const entry = docs.get(path);
    return {
      exists: Boolean(entry),
      id: path.split("/").pop() ?? "",
      updateTime: entry ? new FakeTimestamp(entry.updateTimeMs) : undefined,
      data: () => (entry ? (cloneDoc(entry.data) as Record<string, unknown>) : undefined),
    };
  };

  const db = {
    docs,
    doc: (path: string) => ({
      path,
      get: async () => makeSnap(path),
    }),
    runTransaction: async <T>(fn: (tx: {
      get: (ref: { path: string }) => Promise<ReturnType<typeof makeSnap>>;
      set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      update: (ref: { path: string }, patch: Record<string, unknown>) => void;
    }) => Promise<T>): Promise<T> => {
      const pending: Array<() => void> = [];
      const commitMs = ++clock;
      const tx = {
        get: async (ref: { path: string }) => makeSnap(ref.path),
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          pending.push(() => {
            const resolved = resolveValues(data, commitMs) as Record<string, unknown>;
            const prev = docs.get(ref.path)?.data ?? {};
            docs.set(ref.path, {
              data: opts?.merge ? { ...prev, ...resolved } : resolved,
              updateTimeMs: commitMs,
            });
          });
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          pending.push(() => {
            const existing = docs.get(ref.path);
            if (!existing) throw new Error(`Missing doc ${ref.path}`);
            const resolved = resolveValues(patch, commitMs) as Record<string, unknown>;
            docs.set(ref.path, {
              data: { ...existing.data, ...resolved },
              updateTimeMs: commitMs,
            });
          });
        },
      };
      const result = await fn(tx);
      for (const op of pending) op();
      return result;
    },
  };
  return db;
}

function loadRoute(relativePath: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const moduleExports: Record<string, (...args: unknown[]) => Promise<Response>> = {};
  const moduleObj = { exports: moduleExports };
  runInNewContext(
    outputText,
    {
      module: moduleObj,
      exports: moduleExports,
      require: (name: string) => {
        if (!(name in dependencies)) {
          throw new Error(`Missing test dependency: ${name}`);
        }
        return dependencies[name];
      },
      console,
      process,
      URL,
      Request,
      Response,
      Headers,
      TextDecoder,
      Uint8Array,
      Buffer,
      Date,
      Set,
      Map,
    },
    { timeout: 5000 },
  );
  return moduleObj.exports;
}

class FakeNextResponse extends Response {}
const fakeNext = {
  NextResponse: Object.assign(FakeNextResponse, {
    json: (body: unknown, init?: ResponseInit) => {
      const headers = new Headers(init?.headers);
      headers.set("Content-Type", "application/json");
      return new FakeNextResponse(JSON.stringify(body), { ...init, headers });
    },
  }),
};

function makeNextRequest(url: string, init?: RequestInit) {
  const req = new Request(url, init);
  return Object.assign(req, { nextUrl: new URL(url) });
}

function makeMcpApiDeps(db: ReturnType<typeof createFakeDb>) {
  const checkAuth = async (request: Request) => {
    const header = request.headers.get("authorization");
    if (!header?.startsWith("Bearer ")) {
      return fakeNext.NextResponse.json(
        { error: { code: "MISSING_AUTH", message: "Bearer authentication is required.", retryable: false } },
        { status: 401 },
      );
    }
    const token = header.slice(7);
    const connId = request.headers.get("x-fivehive-connection-id");
    if (connId) {
      const conn = db.docs.get(`mcpConnections/${connId}`)?.data;
      if (!conn || conn.revokedAt || createHash("sha256").update(token).digest("hex") !== conn.secretHash) {
        return fakeNext.NextResponse.json(
          { error: { code: "CONNECTION_INVALID", message: "Invalid connection.", retryable: false } },
          { status: 401 },
        );
      }
      const user = db.docs.get(`users/${String(conn.uid)}`)?.data;
      if (!user || user.banned || !["admin", "member"].includes(String(user.access))) {
        return fakeNext.NextResponse.json(
          { error: { code: "ROLE_REQUIRED", message: "Member or admin access is required.", retryable: false } },
          { status: 403 },
        );
      }
      return { uid: String(conn.uid), access: String(user.access), connection: conn };
    }
    const user = db.docs.get(`users/${token}`)?.data;
    if (!user || user.banned || !["admin", "member"].includes(String(user.access))) {
      return fakeNext.NextResponse.json(
        { error: { code: "ROLE_REQUIRED", message: "Member or admin access is required.", retryable: false } },
        { status: 403 },
      );
    }
    return { uid: token, access: String(user.access), connection: {} };
  };

  return {
    authenticate: checkAuth,
    jsonError: (status: number, code: string, message: string, details?: unknown) =>
      fakeNext.NextResponse.json(
        { error: { code, message, retryable: status >= 500, details } },
        { status },
      ),
    requireScopedCourse: (auth: { connection: Record<string, unknown> }, subjectSlug: string) => {
      const allowed = auth.connection.allowedSubjectSlugs as string[] | undefined;
      if (allowed && !allowed.includes(subjectSlug)) {
        return fakeNext.NextResponse.json(
          { error: { code: "COURSE_SCOPE", message: "Course not allowed.", retryable: false } },
          { status: 403 },
        );
      }
      return null;
    },
  };
}

const mcpSchemaModule = loadRoute("../src/lib/mcpSchema.ts", {
  "ajv/dist/2020": Ajv2020,
  "./mcp-contract/chapter.schema.json": chapterSchema,
  "./mcp-contract/test.schema.json": testSchema,
  "./mcp-contract/frq.schema.json": frqSchema,
});
const validateMcpSchema = mcpSchemaModule.validateMcpSchema as unknown as (contentType: string, content: unknown) => unknown[];

void test("plainContent helpers handle HMAC preview tokens", () => {

  const now = 1_770_000_000_000;
  const issued = plainContent.issuePreviewToken(
    {
      subjectSlug: "ap-biology",
      unitId: "unit-1",
      contentType: "chapter",
      contentId: "chap-1",
      uid: "member-1",
    },
    { now, secret: "test-secret" },
  );
  assert.equal(issued.expiresAt, now + 5 * 60_000);
  assert.ok(issued.url.startsWith("/api/mcp/v1/content/preview?token="));

  const verified = plainContent.verifyPreviewToken(issued.token, {
    now: now + 60_000,
    secret: "test-secret",
  });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.deepEqual(verified.payload, {
      subjectSlug: "ap-biology",
      unitId: "unit-1",
      contentType: "chapter",
      contentId: "chap-1",
      uid: "member-1",
      iat: now,
      exp: now + 5 * 60_000,
    });
  }

  const expired = plainContent.verifyPreviewToken(issued.token, {
    now: now + 5 * 60_000,
    secret: "test-secret",
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, "PREVIEW_TOKEN_EXPIRED");

  const wrongSecret = plainContent.verifyPreviewToken(issued.token, {
    now: now + 1000,
    secret: "other-secret",
  });
  assert.equal(wrongSecret.ok, false);
  if (!wrongSecret.ok) assert.equal(wrongSecret.code, "PREVIEW_TOKEN_INVALID");

  const [payloadPart, sigPart] = issued.token.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      subjectSlug: "ap-chemistry",
      unitId: "unit-1",
      contentType: "chapter",
      contentId: "chap-1",
      uid: "member-1",
      iat: now,
      exp: now + 300_000,
    }),
    "utf8",
  ).toString("base64url");
  const tampered = plainContent.verifyPreviewToken(`${tamperedPayload}.${sigPart}`, {
    now: now + 1000,
    secret: "test-secret",
  });
  assert.equal(tampered.ok, false);
  assert.ok(payloadPart);
});

void test("plain content GET/POST enforces auth, course scope, schema, optimistic concurrency, ordinary docs, and table roundtrip", async () => {
  const connSecret = "conn-secret-1";
  const db = createFakeDb({
    "users/member-1": { data: { access: "member", banned: false } },
    "users/student-1": { data: { access: "user", banned: false } },
    "mcpConnections/conn-bio": {
      data: {
        uid: "member-1",
        secretHash: createHash("sha256").update(connSecret).digest("hex"),
        allowedSubjectSlugs: ["biology"],
      },
    },
    "subjects/biology": {
      data: {
        title: "AP Biology",
        units: [
          {
            id: "u1",
            title: "Unit 1",
            chapters: [
              { id: "human-chap", title: "Human Chapter Title", isPublic: true },
            ],
            tests: [],
          },
        ],
      },
    },
    "subjects/biology/units/u1": {
      data: {
        id: "u1",
        title: "Unit 1",
        chapters: [
          { id: "human-chap", title: "Human Chapter Title", isPublic: true },
        ],
        tests: [],
      },
    },
    "subjects/biology/units/u1/chapters/human-chap": {
      updateTimeMs: 1_770_000_001_234,
      data: {
        id: "human-chap",
        title: "u1/chapter/human-chap",
        author: "Human Author",
        isPublic: true,
        customHumanField: "keep-me",
        createdAt: new FakeTimestamp(1_760_000_000_000),
        data: {
          time: 100,
          version: "2.30.2",
          blocks: [
            { id: "b1", type: "paragraph", data: { text: "Human intro" } },
            { id: "b2", type: "table", data: { content: { row0: ["A", "B"], row1: ["1", "2"] } } },
          ],
        },
      },
    },
  });

  const route = loadRoute("../src/app/api/mcp/v1/content/route.ts", {
    "node:crypto": { randomBytes },
    "next/server": fakeNext,
    "firebase-admin/firestore": { FieldValue: { serverTimestamp: () => SERVER_TIMESTAMP } },
    "@/lib/mcpApi": makeMcpApiDeps(db),
    "@/lib/mcpAdmin": { getAdminDb: () => db },
    "@/lib/mcpSchema": { validateMcpSchema },
    "@/lib/chapter-tables": { restoreChapterTables },
    "@/lib/plainContent": plainContent,
  });

  // 1. Auth & scope gate before reading/returning content
  const unauthGet = await route.GET!(
    makeNextRequest("http://localhost/api/mcp/v1/content?subjectSlug=biology&unitId=u1&contentType=chapter&contentId=human-chap"),
  );
  assert.equal(unauthGet.status, 401);

  const studentGet = await route.GET!(
    makeNextRequest("http://localhost/api/mcp/v1/content?subjectSlug=biology&unitId=u1&contentType=chapter&contentId=human-chap", {
      headers: { Authorization: "Bearer student-1" },
    }),
  );
  assert.equal(studentGet.status, 403);

  const outOfScopeGet = await route.GET!(
    makeNextRequest("http://localhost/api/mcp/v1/content?subjectSlug=chemistry&unitId=u1&contentType=chapter&contentId=human-chap", {
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
    }),
  );
  assert.equal(outOfScopeGet.status, 403);

  // 2. GET human-created article restores tables and uses listing title
  const getHumanRes = await route.GET!(
    makeNextRequest("http://localhost/api/mcp/v1/content?subjectSlug=biology&unitId=u1&contentType=chapter&contentId=human-chap", {
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
    }),
  );
  assert.equal(getHumanRes.status, 200);
  const humanBody = (await getHumanRes.json()) as plainContent.PlainContentResponse;
  assert.equal(humanBody.contentId, "human-chap");
  assert.equal(humanBody.contentType, "chapter");
  assert.deepEqual(humanBody.destination, { subjectSlug: "biology", unitId: "u1", contentId: "human-chap" });
  assert.equal(humanBody.editorUrl, "/admin/subject/biology/u1/chapter/human-chap");
  assert.equal(humanBody.previewUrl, "/subject/biology/unit-1-u1/chapter/human-chap/human-chapter-title");
  assert.equal(humanBody.contentVersion, new Date(1_770_000_001_234).toISOString());
  assert.deepEqual(humanBody.metadata, {
    title: "Human Chapter Title",
    author: "Human Author",
    isPublic: true,
  });
  assert.deepEqual((humanBody.content as { blocks: Array<{ data: { content?: unknown } }> }).blocks[1]!.data.content, [
    ["A", "B"],
    ["1", "2"],
  ]);

  // 3. Stale expectedUpdatedAt is rejected with 409 and does not mutate
  const staleUpdate = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({
        contentType: "chapter",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "human-chap", mode: "update" },
        metadata: { title: "Updated Title" },
        content: humanBody.content,
        expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
      }),
    }),
  );
  assert.equal(staleUpdate.status, 409);

  // 4. Matching expectedUpdatedAt updates human article, preserves isPublic & unknown fields & author, updates listings, writes zero MCP fields
  const updatedContent = {
    time: 200,
    version: "2.30.2",
    blocks: [
      { id: "b1", type: "paragraph", data: { text: "Updated intro" } },
      { id: "b2", type: "table", data: { content: [["X", "Y"], ["3", "4"]] } },
    ],
  };
  const goodUpdate = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({
        contentType: "chapter",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "human-chap", mode: "update" },
        metadata: { title: "Updated Human Chapter" },
        content: updatedContent,
        expectedUpdatedAt: humanBody.contentVersion,
      }),
    }),
  );
  assert.equal(goodUpdate.status, 200);
  const goodUpdateBody = (await goodUpdate.json()) as plainContent.PlainContentResponse;
  assert.equal(goodUpdateBody.metadata.isPublic, true);
  assert.equal(goodUpdateBody.metadata.author, "Human Author");
  assert.equal(goodUpdateBody.metadata.title, "Updated Human Chapter");
  assert.notEqual(goodUpdateBody.contentVersion, humanBody.contentVersion);
  assert.deepEqual((goodUpdateBody.content as { blocks: Array<{ data: { content?: unknown } }> }).blocks[1]!.data.content, [
    ["X", "Y"],
    ["3", "4"],
  ]);

  const storedChapter = db.docs.get("subjects/biology/units/u1/chapters/human-chap")!.data;
  assert.equal(storedChapter.isPublic, true);
  assert.equal(storedChapter.customHumanField, "keep-me");
  assert.equal("revisionManaged" in storedChapter, false);
  assert.equal("mcpImportId" in storedChapter, false);
  assert.equal("currentRevisionId" in storedChapter, false);
  assert.deepEqual((storedChapter.data as { blocks: Array<{ data: { content?: unknown } }> }).blocks[1]!.data.content, {
    row0: ["X", "Y"],
    row1: ["3", "4"],
  });
  const unitListing = (db.docs.get("subjects/biology/units/u1")!.data.chapters as Array<Record<string, unknown>>)[0]!;
  assert.deepEqual(unitListing, { id: "human-chap", title: "Updated Human Chapter", isPublic: true });
  const subjectListing = ((db.docs.get("subjects/biology")!.data.units as Array<Record<string, unknown>>)[0]!.chapters as Array<Record<string, unknown>>)[0]!;
  assert.deepEqual(subjectListing, { id: "human-chap", title: "Updated Human Chapter", isPublic: true });

  // 5. Create test & frq are nonpublic, validate schema, and upsert normal listings without MCP fields
  const badSchema = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: "Bearer member-1" },
      body: JSON.stringify({
        contentType: "test",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "bad-test", mode: "create" },
        metadata: { title: "Bad Test" },
        content: { questions: "not-an-array" },
      }),
    }),
  );
  assert.equal(badSchema.status, 422);

  const createTest = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({
        contentType: "test",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "test-1", mode: "create" },
        metadata: { title: "Unit 1 Practice Test", author: "Lance" },
        content: { questions: [], time: 1800, directions: "Choose best.", isPublic: true, revisionManaged: true },
      }),
    }),
  );
  assert.equal(createTest.status, 201);
  const testBody = (await createTest.json()) as plainContent.PlainContentResponse;
  assert.equal(testBody.metadata.isPublic, false);
  assert.equal(testBody.editorUrl, "/admin/subject/biology/u1/test/test-1");
  assert.equal(testBody.previewUrl, "/subject/biology/unit-1-u1/test/test-1");

  const storedTest = db.docs.get("subjects/biology/units/u1/tests/test-1")!.data;
  assert.equal(storedTest.isPublic, false);
  assert.equal("revisionManaged" in storedTest, false);
  assert.equal("mcpImportId" in storedTest, false);
  assert.equal("currentRevisionId" in storedTest, false);

  const createFrq = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({
        contentType: "frq",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "frq-1", mode: "create" },
        metadata: { title: "Unit 1 FRQ" },
        content: { title: "Unit 1 FRQ", directions: "Show all work.", questions: [], isPublic: true },
      }),
    }),
  );
  assert.equal(createFrq.status, 201);
  const frqBody = (await createFrq.json()) as plainContent.PlainContentResponse;
  assert.equal(frqBody.metadata.isPublic, false);
  assert.equal(frqBody.editorUrl, "/admin/subject/biology/u1/frq/frq-1");
  assert.equal(frqBody.previewUrl, "/subject/biology/unit-1-u1/frq/frq-1");

  const duplicateCreate = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content", {
      method: "POST",
      headers: { Authorization: "Bearer member-1" },
      body: JSON.stringify({
        contentType: "frq",
        destination: { subjectSlug: "biology", unitId: "u1", contentId: "frq-1", mode: "create" },
        metadata: { title: "Unit 1 FRQ" },
        content: { title: "Unit 1 FRQ", directions: "Show all work.", questions: [] },
      }),
    }),
  );
  assert.equal(duplicateCreate.status, 409);

  // Confirm zero import/revision collections created
  for (const key of db.docs.keys()) {
    assert.equal(key.startsWith("mcpImports/"), false);
    assert.equal(key.startsWith("contentRevisions/"), false);
    assert.equal(key.startsWith("contentAssets/"), false);
    assert.equal(key.startsWith("mcpPreviewSessions/"), false);
  }
});

void test("plain content assets uploads raw images to images/uuid.ext with durable Firebase token URL and no MCP records", async () => {
  const connSecret = "conn-secret-asset";
  const db = createFakeDb({
    "users/member-1": { data: { access: "member", banned: false } },
    "mcpConnections/conn-bio": {
      data: {
        uid: "member-1",
        secretHash: createHash("sha256").update(connSecret).digest("hex"),
        allowedSubjectSlugs: ["biology"],
      },
    },
    "mcpConnections/conn-empty": {
      data: {
        uid: "member-1",
        secretHash: createHash("sha256").update(connSecret).digest("hex"),
        allowedSubjectSlugs: [],
      },
    },
  });

  const savedFiles: Array<{ path: string; bytes: Uint8Array; opts: Record<string, unknown> }> = [];
  const storage = {
    bucket: () => ({
      name: "fivehive-test.appspot.com",
      file: (path: string) => ({
        save: async (bytes: Uint8Array, opts: Record<string, unknown>) => {
          savedFiles.push({ path, bytes, opts });
        },
      }),
    }),
  };

  const route = loadRoute("../src/app/api/mcp/v1/content/assets/route.ts", {
    "node:crypto": { createHash, randomUUID: () => "11111111-2222-4333-8444-555555555555" },
    "next/server": fakeNext,
    "@/lib/mcpApi": makeMcpApiDeps(db),
    "@/lib/mcpAdmin": { getAdminStorage: () => storage },
    "@/lib/plainContent": plainContent,
  });

  const emptyScope = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/assets", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-empty", "Content-Type": "image/png" },
      body: PNG_1X1,
    }),
  );
  assert.equal(emptyScope.status, 403);

  const badType = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/assets", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio", "Content-Type": "image/svg+xml" },
      body: "<svg/>",
    }),
  );
  assert.equal(badType.status, 415);

  const spoofedBytes = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/assets", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio", "Content-Type": "image/png" },
      body: JPEG_BYTES,
    }),
  );
  assert.equal(spoofedBytes.status, 422);

  const imageCases: Array<readonly [string, Uint8Array<ArrayBuffer>, string]> = [
    ["image/png", PNG_1X1, "png"],
    ["image/jpeg", JPEG_BYTES, "jpg"],
    ["image/gif", GIF_BYTES, "gif"],
    ["image/webp", WEBP_BYTES, "webp"],
  ];
  for (const [mime, bytes, ext] of imageCases) {
    const res = await route.POST!(
      makeNextRequest("http://localhost/api/mcp/v1/content/assets", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${connSecret}`,
          "x-fivehive-connection-id": "conn-bio",
          "Content-Type": mime,
        },
        body: bytes,
      }),
    );
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      url: string;
      storagePath: string;
      contentType: string;
      sha256: string;
      size: number;
    };
    assert.equal(body.storagePath, `images/11111111-2222-4333-8444-555555555555.${ext}`);
    assert.equal(body.contentType, mime);
    assert.equal(body.size, bytes.byteLength);
    assert.equal(body.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.ok(
      body.url.startsWith("https://firebasestorage.googleapis.com/v0/b/fivehive-test.appspot.com/o/images%2F11111111-2222-4333-8444-555555555555.") &&
        body.url.includes("?alt=media&token=11111111-2222-4333-8444-555555555555"),
      body.url,
    );
  }
  assert.equal(savedFiles.length, 4);
  assert.equal(db.docs.size, 3);
});

void test("plain content preview-session authenticates, verifies destination, issues 5-min HMAC url without storage records", async () => {
  const connSecret = "conn-secret-preview";
  const db = createFakeDb({
    "users/member-1": { data: { access: "member", banned: false } },
    "users/student-1": { data: { access: "user", banned: false } },
    "mcpConnections/conn-bio": {
      data: {
        uid: "member-1",
        secretHash: createHash("sha256").update(connSecret).digest("hex"),
        allowedSubjectSlugs: ["biology"],
      },
    },
    "subjects/biology/units/u1/chapters/chap-1": {
      data: { id: "chap-1", title: "Chap 1", isPublic: false },
    },
  });

  const route = loadRoute("../src/app/api/mcp/v1/content/preview-session/route.ts", {
    "next/server": fakeNext,
    "@/lib/mcpApi": makeMcpApiDeps(db),
    "@/lib/mcpAdmin": { getAdminDb: () => db },
    "@/lib/plainContent": plainContent,
  });

  const unauth = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/preview-session", {
      method: "POST",
      body: JSON.stringify({ contentType: "chapter", destination: { subjectSlug: "biology", unitId: "u1", contentId: "chap-1" } }),
    }),
  );
  assert.equal(unauth.status, 401);

  const wrongScope = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/preview-session", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({ contentType: "chapter", destination: { subjectSlug: "chemistry", unitId: "u1", contentId: "chap-1" } }),
    }),
  );
  assert.equal(wrongScope.status, 403);

  const missingDoc = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/preview-session", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({ contentType: "chapter", destination: { subjectSlug: "biology", unitId: "u1", contentId: "missing" } }),
    }),
  );
  assert.equal(missingDoc.status, 404);

  const docsBefore = db.docs.size;
  const ok = await route.POST!(
    makeNextRequest("http://localhost/api/mcp/v1/content/preview-session", {
      method: "POST",
      headers: { Authorization: `Bearer ${connSecret}`, "x-fivehive-connection-id": "conn-bio" },
      body: JSON.stringify({ contentType: "chapter", destination: { subjectSlug: "biology", unitId: "u1", contentId: "chap-1" } }),
    }),
  );
  assert.equal(ok.status, 200);
  const payload = (await ok.json()) as { url: string; expiresAt: number };
  assert.ok(payload.url.startsWith("/api/mcp/v1/content/preview?token="));
  assert.ok(payload.expiresAt > Date.now() && payload.expiresAt <= Date.now() + 5 * 60_000 + 1000);
  assert.equal(db.docs.size, docsBefore);

  const parsedUrl = new URL(payload.url, "http://localhost");
  const token = parsedUrl.searchParams.get("token")!;
  const verified = plainContent.verifyPreviewToken(token);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.deepEqual(
      {
        subjectSlug: verified.payload.subjectSlug,
        unitId: verified.payload.unitId,
        contentType: verified.payload.contentType,
        contentId: verified.payload.contentId,
        uid: verified.payload.uid,
      },
      {
        subjectSlug: "biology",
        unitId: "u1",
        contentType: "chapter",
        contentId: "chap-1",
        uid: "member-1",
      },
    );
  }
});
