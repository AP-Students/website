import katex from "katex";
import "katex/contrib/mhchem";
import { decode } from "html-entities";
import { katexMacros } from "./katexConfig";
import { contentStrings, qualityDiagnostics } from "./mcpQuality";
import { sanitizeInlineHtml } from "@/components/article-creator/safeHtml";
import { mathSpanPattern, withoutCode } from "./contentMath";

export function renderDiagnostics(content: unknown) {
  const diagnostics = qualityDiagnostics(content);
  for (const [pointer, text] of contentStrings(content)) {
    const sanitized = text
      .split(/(<code\b[^>]*>[\s\S]*?<\/code>|```[\s\S]*?```|\$@[^$]+\$)/g)
      .map((part) =>
        /^<code\b|^```|^\$@[^$]+\$$/.test(part) ? part : sanitizeInlineHtml(part),
      )
      .join("");
    const prose = withoutCode(sanitized);
    for (const match of prose.matchAll(mathSpanPattern)) {
      try {
        katex.renderToString(decode(match[1]), {
          throwOnError: true,
          macros: katexMacros,
        });
      } catch {
        diagnostics.push({
          code: "KATEX_PARSE_ERROR",
          severity: "warning",
          category: "quality",
          targetPointer: pointer,
          message:
            "Expression failed the website's KaTeX configuration; compare with the source.",
        });
      }
    }
  }
  return diagnostics;
}
