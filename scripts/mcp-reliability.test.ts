import assert from "node:assert/strict";
import test from "node:test";
import { qualityDiagnostics, retainedRevisionDiagnostics } from "../src/lib/mcpQuality.ts";
import { revisionHash, bindRevisionAssets } from "../src/lib/mcpRevision.ts";
import { sanitizeQuestionRichText } from "../src/components/article-creator/custom_questions/richText.ts";
import { sanitizeInlineHtml } from "../src/components/article-creator/safeHtml.ts";

void test("old machine findings are recomputed while source disclosures survive", () => {
  const source = { code: "ACCEPTED_BY_AGENT", message: "Source limitation preserved." };
  const unknown = { code: "SOURCE_REVIEW", category: "quality", message: "Review this source." };
  assert.deepEqual(retainedRevisionDiagnostics([
    { code: "HTML_IN_MATH", category: "quality" }, { code: "HTML_IN_MATH" }, source, unknown,
  ]), [source, unknown]);
});

void test("encoded array separators and inequalities follow the real math renderer", () => {
  const diagnostics = (text: string) => qualityDiagnostics({ blocks: [{ data: { text } }] });
  assert.deepEqual(diagnostics(String.raw`$@\begin{array}{cc}1&amp;2\\3&amp;4\end{array}$`), []);
  assert.deepEqual(diagnostics("$@0&lt;t&lt;2$"), []);
  assert.ok(diagnostics("$@x<br>y$").some(d => d.code === "HTML_IN_MATH"));
  assert.ok(diagnostics(String.raw`$@\begin{array}{c}1&amp;2\end{array}$`).some(d => d.code === "ARRAY_COLUMN_OVERFLOW"));
});

void test("residual dollar signs and chemistry typos cannot pass as zero parse errors", () => {
  const codes = (text: string) => qualityDiagnostics({blocks:[{data:{text}}]}).map(d=>d.code);
  for (const text of ["A stray $ remains.", "$2x+3$", "$ @x$", "$@$@x$$"])
    assert.ok(codes(text).includes("MATH_DELIMITERS"), text);
  assert.ok(codes("$@ce{O2}$").includes("MISSING_CHEMISTRY_BACKSLASH"));
  for (const text of ["Price $20 or $1,250.00.", "Price $20.5 or $1.5 million", "$5-$10", "US$5 and C$10", "https://example.test/$path", "<code>$x</code>", "$@x+2$", "C:\\work\\$file"])
    assert.ok(!codes(text).includes("MATH_DELIMITERS"), text);
});

void test("math lint catches renderable wrong escapes and bare expressions without flagging array rows", () => {
  const codes = (text: string) =>
    qualityDiagnostics({ blocks: [{ data: { text } }] }).map((d) => d.code);
  assert.ok(
    codes(String.raw`$@\\left\\|v(t)\\right\\|$`).includes(
      "DOUBLED_MATH_COMMAND",
    ),
  );
  assert.ok(codes("v_{y}(t)<0").includes("ORPHAN_MATH"));
  assert.ok(codes("$@x + $@y$").includes("MATH_DELIMITERS"));
  assert.deepEqual(
    codes(String.raw`$@\begin{array}{cc}1&2\\3&4\end{array}$`),
    [],
  );
});

void test("quality diagnostics are advisory and leave valid HTML, currency, math and literal code intact", () => {
  for (const text of [
    "Cost $25; <b>valid</b> and $@0 < x < 2$.",
    "<code>&lt;br&gt; \\sqrt{x}</code>",
    "Meaningful\tspacing\nand Unicode →",
  ]) {
    assert.deepEqual(qualityDiagnostics({ blocks: [{ data: { text } }] }), []);
  }
  const findings = qualityDiagnostics({
    questions: [
      { question: { value: "Text\0 &lt;br&gt; A is correct. A is correct." } },
    ],
  });
  assert.deepEqual(
    new Set(findings.map((f) => f.code)),
    new Set(["CONTROL_CHARACTER", "ESCAPED_HTML", "DUPLICATE_RATIONALE"]),
  );
  assert.ok(
    findings.every((f) => f.severity === "warning" && f.category === "quality"),
  );
});

void test("revision hashes bind content, image bindings and metadata independently of object property order", () => {
  const first = {
    content: { title: "A", value: 1 },
    assets: [{ sha256: "one" }],
  };
  assert.equal(
    revisionHash(first),
    revisionHash({
      assets: [{ sha256: "one" }],
      content: { value: 1, title: "A" },
    }),
  );
  assert.notEqual(
    revisionHash(first),
    revisionHash({ ...first, assets: [{ sha256: "two" }] }),
  );
  assert.notEqual(
    revisionHash(first),
    revisionHash({ ...first, content: { ...first.content, title: "B" } }),
  );
});

void test("new revisions bind private image requests to themselves while retaining file keys and external links", () => {
  const content = {
    text: "[image:image-a]",
    files: [{ key: "image-a", url: "/api/mcp/v1/assets/a?revisionId=old" }],
    link: "https://example.org/source",
  };
  const next = bindRevisionAssets(content, "new");
  assert.deepEqual(next, {
    ...content,
    files: [{ key: "image-a", url: "/api/mcp/v1/assets/a?revisionId=new" }],
  });
  assert.equal(content.files[0]!.url, "/api/mcp/v1/assets/a?revisionId=old");
});

void test("question and inline sanitizers preserve less-than signs in math and quality catches html/array issues", () => {
  assert.equal(sanitizeQuestionRichText("$@0<t<2$ and $@Q_c<K_c$"), "$@0&lt;t&lt;2$ and $@Q_c&lt;K_c$");
  assert.equal(sanitizeInlineHtml("0 < t < 2"), "0 &lt; t &lt; 2");
  assert.ok(!sanitizeQuestionRichText('<strong onclick="bad()">Text</strong><img src=x onerror=bad()>').includes('<img'));
  assert.ok(!sanitizeQuestionRichText('<strong onclick="bad()">Text</strong>').includes('onclick'));
  const bad = qualityDiagnostics({
    blocks: [{ data: { text: String.raw`$@x<sub>2</sub>$ and $@\begin{array}{cc}a&b&c\end{array}$` } }],
  }).map((d) => d.code);
  assert.ok(bad.includes("HTML_IN_MATH"));
  assert.ok(bad.includes("ARRAY_COLUMN_OVERFLOW"));
  const ok = qualityDiagnostics({
    blocks: [{ data: { text: String.raw`$@\begin{array}{cc}\multicolumn{2}{c}{\text{A \& B}}\\1&2\end{array}$` } }],
  });
  assert.deepEqual(ok, []);
});
