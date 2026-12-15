import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeQuestionRichText, questionRichTree } from "../src/components/article-creator/custom_questions/richText.ts";

void test("math/code text quotes stay in browser-canonical HTML while editing", () => {
  for (const value of ["$@f'(x)$ tail", '$@\\text{"quoted"}$ tail', '```const x = "hello";``` tail', "```const x = 'hello';``` tail"]) {
    assert.equal(sanitizeQuestionRichText(value), value);
  }
});

void test("an unfinished formula cannot consume the following paragraph or formula", () => {
  const input = '<div>$@x + unfinished</div><div><strong>Keep this paragraph.</strong> $@y+1$</div>';
  assert.equal(sanitizeQuestionRichText(input), input);
  const tree = questionRichTree(sanitizeQuestionRichText(input));
  assert.equal(tree.length, 2);
  assert.ok(JSON.stringify(tree).includes('"tag":"strong"'));
});

void test("malformed math stops at newlines, table cells and another opening marker", () => {
  for (const input of [
    '$@unfinished\n<strong>Keep this line.</strong> $@y+1$',
    '<table><tr><td>$@unfinished</td><td>$@y+1$</td></tr></table>',
    '$@unfinished $@y+1$',
    '$@unfinished <strong>Keep this.</strong> $@y+1$',
  ]) {
    const saved = sanitizeQuestionRichText(input);
    assert.equal(saved, input);
    assert.equal(sanitizeQuestionRichText(saved), saved);
  }
});

void test("assessment table rows survive sanitization and editor round trips", () => {
  const value = '<table><thead><tr><th>Trial</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>$@0<x<2$</td></tr></tbody></table>';
  const saved = sanitizeQuestionRichText(value);
  assert.equal(saved, value.replace('$@0<x<2$', '$@0&lt;x&lt;2$'));
  assert.equal(sanitizeQuestionRichText(saved), saved);
  assert.equal((questionRichTree(saved)[0] as { tag: string }).tag, "table");
  assert.ok(JSON.stringify(questionRichTree(saved)).includes("$@0&lt;x&lt;2$"));
});

void test("table markup cannot retain handlers, injected scripts or unsafe attributes", () => {
  const saved = sanitizeQuestionRichText('<table onclick="alert(1)"><tr><td style="position:fixed">Data<script>alert(1)</script></td></tr></table>');
  assert.ok(saved.includes("<table>"));
  assert.ok(!/onclick|style=|<script|alert\(/.test(saved));
});

void test("math and fenced code are escaped before entering an HTML editor", () => {
  for (const payload of ['$@<img src=x onerror=alert(1)>$', '$@<b onclick=alert(1)>x</b>$', '```<svg onload=alert(1)>```']) {
    const saved = sanitizeQuestionRichText(payload);
    assert.ok(!/<(?:img|b|svg)\b/.test(saved), saved);
    assert.ok(saved.includes('&lt;'), saved);
    assert.equal(sanitizeQuestionRichText(saved), saved);
  }
});

void test("merged assessment headers keep only validated table attributes", () => {
  const saved = sanitizeQuestionRichText('<table><tr><th colspan="2" rowspan="3" scope="colgroup" onclick="bad()">Group</th></tr><tr><td colspan="-1" scope="bad">Value</td></tr></table>');
  assert.ok(saved.includes('colspan="2" rowspan="3" scope="colgroup"'), saved);
  assert.ok(!/onclick|colspan="-1"|scope="bad"/.test(saved));
  assert.ok(JSON.stringify(questionRichTree(saved)).includes('colSpan'));
});
