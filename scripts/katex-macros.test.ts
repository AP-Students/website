import assert from "node:assert/strict";
import { test } from "node:test";
import katex from "katex";
import { katexMacros } from "../src/lib/katexConfig.ts";

const render = (tex: string) =>
  katex.renderToString(tex, { throwOnError: true, macros: { ...katexMacros } }).replace(/<annotation[^>]*>.*?<\/annotation>/, "");

// Every command in the FiveHive guideline notation and units tables.
const GUIDELINE_COMMANDS = [
  "a\\ b", "a\\\\b", "\\text{hi}", "\\textbf{hi}", "\\textit{hi}", "\\boldsymbol{v}", "\\textcolor{red}{x}",
  "5\\%", "\\dfrac{1}{2}", "\\ldots", "\\mathdollar 5", "\\times", "\\cdot", "\\div", "\\pm", "\\approx",
  "\\neq", "\\geq", "\\leq", "\\propto", "\\therefore", "a\\ratio b", "30\\degree", "\\perp", "\\parallel",
  "\\cap", "\\cup", "\\Integer", "\\Natural", "\\Real", "\\infty", "f\\prime", "\\displaystyle\\lim_{x\\to a}",
  "\\displaystyle\\int_{a}^{b}f\\left(x\\right)\\,dx", "\\displaystyle\\sum_{i=a}^{b}", "\\log_b\\left(x\\right)",
  "\\ln\\left(x\\right)", "\\sin", "\\cos", "\\tan", "\\sec", "\\csc", "\\cot", "\\arcsin", "\\arccos", "\\arctan",
  "\\alpha", "\\beta", "\\theta", "\\Delta", "20\\unit{N}", "\\qty{20}{N}", "25^\\circ\\text{C}",
];

test("every guideline command renders", () => {
  for (const tex of GUIDELINE_COMMANDS) assert.doesNotThrow(() => render(tex), tex);
});

test("set macros match their blackboard-bold letters", () => {
  for (const [macro, expected] of [["\\Integer", "\\mathbb{Z}"], ["\\Natural", "\\mathbb{N}"], ["\\Real", "\\mathbb{R}"]]) {
    assert.equal(render(`x\\in${macro}`), render(`x\\in${expected}`), macro);
  }
});

test("dollar macro renders a dollar sign without a literal delimiter", () => {
  assert.ok(!katexMacros["\\mathdollar"].includes("$"));
  assert.ok(render("\\mathdollar 5").includes("$"));
});
