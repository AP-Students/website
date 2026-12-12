import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeQuestionRichText, questionRichTree } from "../src/components/article-creator/custom_questions/richText.ts";

test("assessment table rows survive sanitization and editor round trips", () => {
  const value = '<table><thead><tr><th>Trial</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>$@0<x<2$</td></tr></tbody></table>';
  const saved = sanitizeQuestionRichText(value);
  assert.equal(saved, value.replace('$@0<x<2$', '$@0&lt;x&lt;2$'));
  assert.equal(sanitizeQuestionRichText(saved), saved);
  assert.equal((questionRichTree(saved)[0] as { tag: string }).tag, "table");
  assert.ok(JSON.stringify(questionRichTree(saved)).includes("$@0&lt;x&lt;2$"));
});

test("table markup cannot retain handlers, injected scripts or unsafe attributes", () => {
  const saved = sanitizeQuestionRichText('<table onclick="alert(1)"><tr><td style="position:fixed">Data<script>alert(1)</script></td></tr></table>');
  assert.ok(saved.includes("<table>"));
  assert.ok(!/onclick|style=|<script|alert\(/.test(saved));
});

test("math and fenced code are escaped before entering an HTML editor", () => {
  for (const payload of ['$@<img src=x onerror=alert(1)>$', '$@<b onclick=alert(1)>x</b>$', '```<svg onload=alert(1)>```']) {
    const saved = sanitizeQuestionRichText(payload);
    assert.ok(!/<(?:img|b|svg)\b/.test(saved), saved);
    assert.ok(saved.includes('&lt;'), saved);
    assert.equal(sanitizeQuestionRichText(saved), saved);
  }
});

test("merged assessment headers keep only validated table attributes", () => {
  const saved = sanitizeQuestionRichText('<table><tr><th colspan="2" rowspan="3" scope="colgroup" onclick="bad()">Group</th></tr><tr><td colspan="-1" scope="bad">Value</td></tr></table>');
  assert.ok(saved.includes('colspan="2" rowspan="3" scope="colgroup"'), saved);
  assert.ok(!/onclick|colspan="-1"|scope="bad"/.test(saved));
  assert.ok(JSON.stringify(questionRichTree(saved)).includes('colSpan'));
});
