import DOMPurify from "dompurify";
import { escapeHtmlText, sanitizeInlineHtml, tableCellAttributes } from "../safeHtml.ts";
import { decode } from "html-entities";

/**
 * The tags the question and response editors can actually produce. `sup`,
 * `sub` and the list tags are here because the FRQ response toolbar has
 * buttons that emit them: leaving them off meant a student's own superscript
 * survived into storage and was then stripped back out by the page that read
 * the response back to them, so "x²" was shown to its author as "x2".
 *
 * Attributes are restricted to validated table-cell spans and header scopes.
 */
const allowedTags = [
  "strong",
  "b",
  "em",
  "i",
  "u",
  "mark",
  "br",
  "div",
  "sup",
  "sub",
  "ul",
  "ol",
  "li",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
];

// Inline math cannot cross a new opener, line break or HTML block boundary.
// An unfinished formula stays editable text instead of hiding later content.
export const questionMathSource = String.raw`\$@(?:(?!\$@|<\/?(?:div|p|br|table|thead|tbody|tfoot|tr|th|td|ul|ol|li|h[1-6])\b[^>]*>)[^$\r\n])+\$(?!@)`;
export const questionLiteralSource = "```[\\s\\S]*?```|" + questionMathSource;

function protectLiterals(value: string) {
  const saved: string[] = [];
  let prefix = "\uE020FH";
  while (value.includes(prefix)) prefix += "X";
  const text = value.replace(new RegExp(questionLiteralSource, "gi"), match => {
    const token = `${prefix}${saved.length}\uE021`;
    saved.push(match);
    return token;
  });
  return { text, restore: (html: string, transform = (s: string) => s) =>
    html.replace(new RegExp(`${prefix}(\\d+)\uE021`, "g"), (_, n: string) => transform(saved[Number(n)] ?? "")) };
}

function sanitizeStructure(value: string) {
  const purified = typeof DOMPurify?.sanitize === "function"
    ? DOMPurify.sanitize(value, { ALLOWED_TAGS: allowedTags, ALLOWED_ATTR: ["colspan", "rowspan", "scope"] })
    : value;
  return sanitizeInlineHtml(purified, { lines: true, tables: true }).replace(
    /<\/?([A-Za-z][A-Za-z0-9]*)\b[^>]*>/g,
    (tag, name: string) => allowedTags.includes(name.toLowerCase()) ? tag : "",
  );
}

/**
 * Questions intentionally support a very small rich-text vocabulary. Keeping
 * this canonical at both edit and render time also makes legacy plain text a
 * safe, compatible input.
 */
export function sanitizeQuestionRichText(value: string): string {
  // Protect code fences and $@...$ math spans from HTML parsers so "<" inside
  // inequalities (e.g. $@0<x<2$) is never eaten as an unknown HTML tag.
  const protectedContent = protectLiterals(value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ""));
  const protectedValue = protectedContent.text;
  // These values go into contentEditable.innerHTML, so restore text, never
  // executable markup. Decode first so repeated editor saves are idempotent.
  // Quotes are ordinary text here, not attribute delimiters. Encoding them
  // differs from browser innerHTML serialization and causes caret-resetting
  // rewrites on every controlled editor update.
  const restore = (text: string) => protectedContent.restore(text, value => escapeHtmlText(decode(value)));

  if (typeof window === "undefined") {
    return restore(sanitizeStructure(protectedValue));
  }

  const template = document.createElement("template");
  // Normalize browser editing-command output before sanitizing attributes away.
  template.innerHTML = protectedValue;
  template.content.querySelectorAll("b").forEach((node) => {
    const strong = document.createElement("strong");
    strong.innerHTML = node.innerHTML;
    node.replaceWith(strong);
  });
  template.content.querySelectorAll("i").forEach((node) => {
    const em = document.createElement("em");
    em.innerHTML = node.innerHTML;
    node.replaceWith(em);
  });
  // Browser editing commands can emit styled spans for a highlight. Convert
  // those to the semantic mark element before storing the value.
  template.content.querySelectorAll("span").forEach((node) => {
    const style = node.getAttribute("style") ?? "";
    const backgroundValue = style.match(
      /background(?:-color)?\s*:\s*([^;]+)/i,
    )?.[1];
    // Chromium commonly serializes `hiliteColor: transparent` as rgba(0, 0,
    // 0, 0). Treat both forms as removal, rather than converting them back
    // into a mark on every editor update.
    const isTransparentBackground =
      !backgroundValue ||
      /transparent|rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/i.test(
        backgroundValue,
      );
    if (backgroundValue && !isTransparentBackground) {
      const mark = document.createElement("mark");
      mark.innerHTML = node.innerHTML;
      node.replaceWith(mark);
    } else if (/text-decoration\s*:\s*underline/i.test(style)) {
      const underline = document.createElement("u");
      underline.innerHTML = node.innerHTML;
      node.replaceWith(underline);
    } else {
      node.replaceWith(...Array.from(node.childNodes));
    }
  });
  // List tags are deliberately absent: an empty `li` is a bullet the author is
  // still typing into, and removing it would collapse the list under the caret.
  template.content
    .querySelectorAll("strong, em, u, mark, sup, sub")
    .forEach((node) => {
      if (!node.textContent && !node.querySelector("br")) node.remove();
    });
  return restore(sanitizeStructure(template.innerHTML));
}

export type QuestionRichNode = string | { tag: string; attrs?: { colSpan?: number; rowSpan?: number; scope?: string }; children: QuestionRichNode[] };

/** The same attribute-free tree on server and browser; math is opaque text. */
export function questionRichTree(sanitized: string): QuestionRichNode[] {
  const { text: html, restore } = protectLiterals(sanitized);
  const root: { tag: string; children: QuestionRichNode[] } = { tag: "root", children: [] };
  const stack = [root];
  let last = 0;
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)\/?\s*>/gi)) {
    if (m.index > last) stack.at(-1)!.children.push(restore(html.slice(last, m.index)));
    last = m.index + m[0].length;
    const tag = m[2]!.toLowerCase();
    if (!allowedTags.includes(tag)) continue;
    if (m[1]) {
      const index = stack.map(node => node.tag).lastIndexOf(tag);
      if (index > 0) stack.length = index;
    } else {
      // HTML inserts tbody around bare rows. Do the same during SSR so old
      // stored tables and the browser's sanitized DOM hydrate identically.
      if (tag === "tr" && stack.at(-1)!.tag === "table") {
        const body = { tag: "tbody", children: [] as QuestionRichNode[] };
        stack.at(-1)!.children.push(body);
        stack.push(body);
      }
      const cells = tableCellAttributes(tag, m[3] ?? "");
      const attrs = Object.fromEntries(Object.entries(cells).map(([name, value]) =>
        [name === "colspan" ? "colSpan" : name === "rowspan" ? "rowSpan" : name, name === "scope" ? value : Number(value)]));
      const node = { tag, ...(Object.keys(attrs).length ? { attrs } : {}), children: [] as QuestionRichNode[] };
      stack.at(-1)!.children.push(node);
      if (tag !== "br") stack.push(node);
    }
  }
  if (last < html.length) stack.at(-1)!.children.push(restore(html.slice(last)));
  return root.children;
}

/**
 * The one highlight colour: `RichTextEditor` applies it with `hiliteColor`, and
 * it is Tailwind's `yellow-200`, which every surface paints a `mark` with.
 */
export const HIGHLIGHT_COLOR = "#fef08a";

const FRAGMENT_START = "<!--StartFragment-->";
const FRAGMENT_END = "<!--EndFragment-->";

/**
 * On Windows the clipboard hands a page its HTML as a whole document —
 * `<html>\r\n<body>\r\n<!--StartFragment-->…<!--EndFragment-->\r\n</body>\r\n</html>`.
 * Only the part between the markers was copied. The line breaks around it
 * belong to the wrapper, and the editor's `white-space: pre-wrap` showed each
 * one as an empty line around the pasted text.
 */
export function extractClipboardFragment(html: string): string {
  const start = html.indexOf(FRAGMENT_START);
  const end = html.lastIndexOf(FRAGMENT_END);
  if (start === -1 || end < start) return html;
  return html.slice(start + FRAGMENT_START.length, end);
}

/**
 * Whether a CSS `font-weight` value reads as bold. 600 (semibold) and up is
 * where browsers switch to a bold face; an empty value means "not set here".
 */
export function isBoldFontWeight(value: string): boolean {
  const weight = value.trim().toLowerCase();
  if (weight === "bold" || weight === "bolder") return true;
  if (weight === "") return false;
  const numeric = Number(weight);
  return Number.isFinite(numeric) && numeric >= 600;
}

/**
 * Cuts clipboard HTML down to what was copied, with bold expressed as tags,
 * before any editor reads it.
 *
 * - Windows wraps the copy in a CRLF-padded document (see
 *   `extractClipboardFragment`). Kept, those line breaks showed as empty lines
 *   in a question box and as two stray spaces in a caption.
 * - Google Docs wraps every copy in `<b style="font-weight:normal"
 *   id="docs-internal-guid-…">` and marks its real bold on spans with
 *   `font-weight:700`. Every editor here reads `<b>` as bold and drops span
 *   styles, so anything pasted from Docs came out entirely bold. The wrapper is
 *   unwrapped, and a bold span gets a `<strong>` so the real bold survives.
 */
export function normalizePastedHtml(html: string): string {
  const fragment = extractClipboardFragment(html);
  if (typeof window === "undefined") return fragment;

  const template = document.createElement("template");
  template.innerHTML = fragment;
  // Clipboard metadata (`<meta charset="utf-8">` from Docs and from Chrome on
  // macOS). Left in front of the text, it made the sanitizer's HTML parser drop
  // a leading space from the paste.
  template.content.querySelectorAll("meta").forEach((node) => node.remove());
  template.content
    .querySelectorAll<HTMLElement>("b, strong")
    .forEach((node) => {
      const weight = node.style.fontWeight;
      if (weight && !isBoldFontWeight(weight)) {
        node.replaceWith(...Array.from(node.childNodes));
      }
    });
  template.content.querySelectorAll<HTMLElement>("span").forEach((node) => {
    if (!isBoldFontWeight(node.style.fontWeight)) return;
    if (node.closest("b, strong")) return;
    // Inside the span rather than around it, so the span's other styles (a
    // highlight background, an underline) still reach the editor's sanitizer.
    const strong = document.createElement("strong");
    strong.append(...Array.from(node.childNodes));
    node.append(strong);
    // The weight is a tag now. Dropping it from the style keeps a second pass
    // (the article editor's paste listener runs before a question box's own
    // handler) from wrapping it in another `<strong>`.
    node.style.removeProperty("font-weight");
  });
  return template.innerHTML;
}

/** Whether a CSS colour (hex, `rgb()` or `rgba()`) is `HIGHLIGHT_COLOR`. */
export function isHighlightColor(value: string): boolean {
  const color = value.trim().toLowerCase();
  if (color === HIGHLIGHT_COLOR) return true;
  const channels = color.match(
    /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (!channels) return false;
  if (channels[4] !== undefined && parseFloat(channels[4]) === 0) return false;
  const hex = channels
    .slice(1, 4)
    .map((channel) => Number(channel).toString(16).padStart(2, "0"))
    .join("");
  return `#${hex}` === HIGHLIGHT_COLOR;
}

/**
 * Sanitizes HTML from a paste. A copy serializes the source text's *computed*
 * style onto a span, including the background of whatever it sat on, and
 * `sanitizeQuestionRichText` reads any span background as a highlight. That is
 * right for this editor's own `hiliteColor` output but wrong for a copy: text
 * copied off any white surface — another question box included — was pasted
 * back highlighted. Only a background in the highlight colour survives here, so
 * highlighted text still keeps its highlight when copied between boxes.
 */
export function sanitizePastedQuestionRichText(html: string): string {
  const fragment = normalizePastedHtml(html);
  if (typeof window === "undefined") return sanitizeQuestionRichText(fragment);

  const template = document.createElement("template");
  template.innerHTML = fragment;
  template.content.querySelectorAll<HTMLElement>("[style]").forEach((node) => {
    if (isHighlightColor(node.style.backgroundColor)) return;
    node.style.removeProperty("background");
    node.style.removeProperty("background-color");
  });
  return sanitizeQuestionRichText(template.innerHTML);
}

export function richTextToPlainText(value: string): string {
  if (typeof window === "undefined") return value.replace(/<[^>]*>/g, "");
  const template = document.createElement("template");
  template.innerHTML = sanitizeQuestionRichText(value);
  return template.content.textContent ?? "";
}

/**
 * List markers and indent, kept here because three separate surfaces have to
 * agree on them: the MCQ authoring box, the FRQ response box, and the renderer
 * that reads either one back. Tailwind's preflight resets `list-style`,
 * `margin` and `padding` on `ul`/`ol`, so every surface showing a list has to
 * ask for them again — and when one of them forgot, bullets a student typed
 * were simply invisible while they typed them (#357).
 *
 * The plain and `[&_…]` forms are both spelled out rather than derived from
 * one another because Tailwind's scanner only sees literal class strings.
 */
export const UNORDERED_LIST_CLASSES = "my-2 list-disc pl-6";

export const ORDERED_LIST_CLASSES = "my-2 list-decimal pl-6";

/** The same rules, applied from a contentEditable host's own class list. */
export const RICH_TEXT_LIST_CLASSES =
  "[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6";
