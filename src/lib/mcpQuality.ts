import contract from "./mcp-contract/quality-contract.json" with { type: "json" };
import { decode } from "html-entities";
import { mathSpanPattern, withoutCode } from "./contentMath.ts";

export type QualityDiagnostic = {
  code: string;
  severity: "warning";
  category: "quality";
  targetPointer: string;
  message: string;
  confidence?: string;
  suggestedAction?: string;
};
export const qualityContract = contract;

/** Recompute machine lint for this renderer; preserve source/user disclosures. */
export function retainedRevisionDiagnostics(saved: unknown[]): unknown[] {
  const generated = new Set<string>([
    ...contract.rules.map(rule => rule.code), "MATH_DELIMITERS", "MISSING_CHEMISTRY_BACKSLASH",
    "HTML_IN_MATH", "ARRAY_COLUMN_OVERFLOW", "ORPHAN_MATH", "KATEX_PARSE_ERROR",
  ]);
  return saved.filter(item => {
    if (!item || typeof item !== "object") return true;
    const d = item as { code?: unknown; category?: unknown };
    return !((d.category === undefined || d.category === "quality") && typeof d.code === "string" && generated.has(d.code));
  });
}

/** Source boundaries excluded from residual visible-math checks. */
export function residualMathText(text: string): string {
  return withoutCode(text)
    .replace(mathSpanPattern, "")
    .replace(/<[^>]*\bhref\s*=\s*["'][^"']*["'][^>]*>/g, "")
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+|(?:[A-Za-z]:[\\/]|\\\\[A-Za-z0-9_.-]+\\)[^\s<>]+/g, "")
    .replace(/(?<![\w$\\])(?:(?:US|C|CA|AU|NZ|HK)\$|\$)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\w$]|[.,]\d|[+*/^_=<>])(?=$|\s|[;:!?)]|[-–—](?=\$)|[.,](?:\s|$))/g, "");
}

export function* contentStrings(
  value: unknown,
  pointer = "",
): Generator<[string, string]> {
  if (typeof value === "string") yield [pointer, value];
  else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++)
      yield* contentStrings(value[i], `${pointer}/${i}`);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value))
      yield* contentStrings(
        child,
        `${pointer}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`,
      );
  }
}

export function qualityDiagnostics(content: unknown): QualityDiagnostic[] {
  const result: QualityDiagnostic[] = [];
  for (const [pointer, text] of contentStrings(content)) {
    if (
      !/\/(text|value|caption|message|title|directions|description|content|name|prompt|label|modelAnswer|feedback)$|\/items\/\d+$|\/content\/\d+\/\d+$/.test(
        pointer,
      )
    )
      continue;
    const prose = withoutCode(text);
    for (const rule of contract.rules)
      if (new RegExp(rule.pattern).test(prose))
        result.push({
          code: rule.code,
          severity: "warning",
          category: "quality",
          targetPointer: pointer,
          message: rule.message,
          confidence: "confidence" in rule ? rule.confidence : "suspected",
          suggestedAction:
            "Compare with the source, correct supported differences, and recheck.",
        });
    const remaining = residualMathText(prose);
    if (
      remaining.includes("$") ||
      /(?<!\\)\$[^$]*\\[A-Za-z]+[^$]*\$/.test(remaining)
    )
      result.push({
        code: "MATH_DELIMITERS",
        severity: "warning",
        category: "quality",
        targetPointer: pointer,
        message:
          "Possible unclosed or alternate math delimiter. Preserve currency and literal examples.",
      });
    if (/(?<![\\A-Za-z])ce\{/.test(prose))
      result.push({code:"MISSING_CHEMISTRY_BACKSLASH",severity:"warning",category:"quality",targetPointer:pointer,message:"Chemistry ce{...} is missing its backslash; compare with the source."});
    for (const match of prose.matchAll(mathSpanPattern)) {
      // Stored rich text escapes array separators and inequalities for transport.
      // The renderer decodes those entities inside math before KaTeX.
      const tex = decode(match[1]);
      if (/<\/?[a-z][a-z0-9]*\b[^>]*>/i.test(tex))
        result.push({code:"HTML_IN_MATH",severity:"warning",category:"quality",targetPointer:pointer,message:"HTML or an escaped entity remains inside a formula; convert its formatting to TeX."});
      for (const arr of tex.matchAll(/\\begin\{array\}\{([^{}]+)\}/g)) {
        const spec = arr[1]!;
        const cols = (spec.match(/[lcr]/g) ?? []).length;
        if (!cols || /[^lcr|\s]/.test(spec)) continue;
        let depth = 0, nested = 0, cells = 1, i = (arr.index ?? 0) + arr[0].length;
        while (i < tex.length) {
          if (tex.startsWith("\\end{array}", i) && !nested) {
            if (cells > cols) result.push({code:"ARRAY_COLUMN_OVERFLOW",severity:"warning",category:"quality",targetPointer:pointer,message:`Array row has ${cells} cells but declares ${cols} columns.`});
            break;
          }
          const env = /^\\(begin|end)\{[^}]+\}/.exec(tex.slice(i));
          if (env) { nested += env[1] === "begin" ? 1 : -1; i += env[0].length; continue; }
          const multi = /^\\multicolumn\{(\d+)\}/.exec(tex.slice(i));
          if (multi && !depth && !nested) cells += Number(multi[1]) - 1;
          if (tex.startsWith("\\\\", i)) {
            if (!depth && !nested && cells > cols) result.push({code:"ARRAY_COLUMN_OVERFLOW",severity:"warning",category:"quality",targetPointer:pointer,message:`Array row has ${cells} cells but declares ${cols} columns.`});
            if (!depth && !nested) cells = 1;
            i += 2; continue;
          }
          const ch = tex[i];
          if (ch === "\\") { i += 2; continue; }
          if (ch === "{") depth++;
          else if (ch === "}") depth--;
          else if (ch === "&" && !depth && !nested) cells++;
          i++;
        }
      }
    }
    if (
      /\\(?:d?frac|sqrt|ce|qty|unit|begin|end|times|neq|int|sum|langle|rangle|sec|csc|cot|sin|cos|tan|ln|log|lim|approx|pm|div|cdot|leq|geq|to|rightleftharpoons|vec|hat|boldsymbol|text|left|right)\b|\\\||[\^_]\{[^}]+\}/.test(
        remaining,
      )
    )
      result.push({
        code: "ORPHAN_MATH",
        severity: "warning",
        category: "quality",
        targetPointer: pointer,
        message: "Possible LaTeX outside a supported math span.",
      });
  }
  return result;
}
