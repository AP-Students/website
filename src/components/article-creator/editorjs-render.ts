import type { OutputData } from "@editorjs/editorjs";
import type { BlockData, Config } from "editorjs-parser";
import edjsParser from "editorjs-parser";
import { decode } from "html-entities";
import katex from "katex";
import "katex/contrib/mhchem";
import hljs from "highlight.js";
import "@/styles/highlightjs.css";
import type { QuestionFormat } from "@/types/questions";
import "@/styles/katexStyling.css";
import styles from "./Renderer.module.css";
import { sanitizeAlignment } from "./alignment";
import { katexMacros } from "@/lib/katexConfig";
import { renderRichCaptionToHtml } from "./caption-rich-text/render";
import { coerceRichCaption } from "./caption-rich-text/convert";
import { escapeHtml, oneOf, safeUrl, sanitizeInlineHtml } from "./safeHtml";

// Tool names the "alignment" BlockTune is registered on (see Editor.tsx).
const ALIGNABLE_TYPES = new Set(["paragraph", "header", "list"]);

// DOM-free entity decoder so this module can run during server rendering.
// Previously this used `document.createElement("textarea")`, which kept the
// whole renderer client-only. `html-entities` decodes named + numeric entities
// without a DOM.
export function decodeEntities(str: string): string {
  return decode(str);
}

export { katexMacros } from "@/lib/katexConfig";

// Only the LaTeX ($@...$) is decoded, since KaTeX needs "<" and not "&lt;".
// The rest is stored HTML and goes through transformText (the inline
// sanitizer by default). Don't decode it: that turns typed text like
// "<img ...>" into real HTML. Table cells are plain text, so they decode and
// then escape.
function parseLatex(
  text: string,
  transformText: (part: string) => string = sanitizeInlineHtml,
): string {
  if (typeof text !== "string") return "";
  return text
    .split(/(<code\b[^>]*>[\s\S]*?<\/code>|\$@[^$]+\$)/g)
    .map((part) => {
      if (/^\$@[^$]+\$$/.test(part)) {
        const expr = decodeEntities(part.slice(2, -1));
        const rendered = katex.renderToString(expr, {
          throwOnError: false,
          output: "html",
          macros: katexMacros,
        });
        return `<span data-math-scroll style="display:inline-block;max-width:100%;overflow:visible;vertical-align:middle">${rendered}</span>`;
      }
      return transformText(part);
    })
    .join("");
}

const plainText = (part: string) => escapeHtml(decodeEntities(part));

const ALERT_TYPES = [
  "primary",
  "secondary",
  "info",
  "success",
  "warning",
  "danger",
  "light",
  "dark",
] as const;
const ALERT_ALIGNS = ["left", "center", "right"] as const;
const COUNTER_TYPES = [
  "numeric",
  "lower-roman",
  "upper-roman",
  "lower-alpha",
  "upper-alpha",
] as const;

const wholeNumber = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;

const customParsers: Record<
  string,
  (data: BlockData, _config: Config) => string
> = {
  alert: (data, _config) => {
    const { align, message, type } = data as {
      align: string;
      message: string;
      type: string;
    };
    return `<div class="cdx-alert cdx-alert-align-${oneOf(align, ALERT_ALIGNS, "left")} cdx-alert-${oneOf(type, ALERT_TYPES, "info")}">
      <div class="cdx-alert__message" contenteditable="true" data-placeholder="Type here..." data-empty="false">
        ${sanitizeInlineHtml(message, { lines: true })}
      </div>
    </div>`;
  },

  code: (data, _config) => {
    const { code } = data as { code: string };
    const highlighted = hljs.highlightAuto(code).value;
    return `<pre class="code"><code>${highlighted}</code></pre>`;
  },

  delimiter: (_data, _config) => {
    return "<hr />";
  },

  embed: (data, _config) => {
    const { caption, regex, embed, source, height, width } = data as {
      caption: string;
      regex: string;
      embed: string;
      source: string;
      height: number;
      width: number;
    };
    // Only real web pages can be embedded, never javascript: or data: URLs.
    const src = safeUrl(embed, { relative: false });
    if (!src) return "";
    return `<div class="cdx-block embed-tool">
      <preloader class="embed-tool__preloader">
        <div class="embed-tool__url">${escapeHtml(decode(String(source ?? "")))}</div>
      </preloader>
      <iframe class="rounded-lg w-full" height="${wholeNumber(height, 320)}" width="${wholeNumber(width, 580)}" style="margin: 0 auto;" frameborder="0" scrolling="no" allowtransparency="true" src="${src}" class="embed-tool__content"></iframe>
      <figcaption class="fig-cap">${sanitizeInlineHtml(caption)}</figcaption>
    </div>`;
  },

  math: (data, _config) => {
    const { text } = data as { text: string };
    return katex.renderToString(text, {
      output: "html",
      throwOnError: true,
      displayMode: true,
      macros: katexMacros,
    });
  },

  paragraph: (data, _config) => {
    const { text } = data as { text: string };
    const parsedText = parseLatex(text);
    return `<p class="paragraph">${parsedText}</p>`;
  },

  header: (data, _config) => {
    const { text, level } = data as { text: string; level: number };
    const lvl = Math.min(Math.max(level || 1, 1), 6);
    const parsedText = parseLatex(text);
    return `<h${lvl}>${parsedText}</h${lvl}>`;
  },

  quote: (data, _config) => {
    const { alignment, caption, text } = data as {
      alignment: string;
      caption: string;
      text: string;
    };
    // Quote's own native settings only ever offer left/center (see
    // @editorjs/quote's renderSettings), so only "center" needs a style.
    const style = alignment === "center" ? ' style="text-align:center"' : "";
    return `<blockquote${style}>
      <p class="mb-3">${sanitizeInlineHtml(text)}</p>
      <cite>${sanitizeInlineHtml(caption)}</cite>
    </blockquote>`;
  },

  table: (data, _config) => {
    const { withHeadings, content } = data as {
      withHeadings: boolean;
      content: string[][];
    };
    if (content.length === 0) {
      return "<table></table>";
    }
    const cellClass = "border border-black px-3 py-1.5 text-center";
    const rows = content.map((row, index) => {
      if (withHeadings && index === 0) {
        return `<tr>${row.reduce(
          (acc, cell) =>
            acc +
            `<th class="${cellClass}">${parseLatex(cell, plainText)}</th>`,
          "",
        )}</tr>`;
      }

      // For other rows, use <td> tags
      return `<tr>${row.reduce(
        (acc, cell) =>
          acc + `<td class="${cellClass}">${parseLatex(cell, plainText)}</td>`,
        "",
      )}</tr>`;
    });
    const thead = withHeadings ? `<thead>${rows.shift()}</thead>` : "";
    const tbody = `<tbody>${rows.join("")}</tbody>`;

    return `<div class="overflow-x-auto" tabindex="0" role="region" aria-label="Scrollable table"><table class="border-collapse border border-black">${thead}${tbody}</table></div>`;
  },

  list: (data, _config) => {
    const { style, items, meta } = data;
    const start =
      typeof meta?.start === "number" && Number.isInteger(meta.start)
        ? meta.start
        : undefined;
    const counterType = meta?.counterType
      ? oneOf(meta.counterType, COUNTER_TYPES, "numeric")
      : undefined;

    const renderItems = (items: typeof data.items, depth = 0): string => {
      if (!items || items.length === 0) return "";

      if (style === "checklist") {
        return `<div class="checklist depth-${depth}">
        ${items
          .map((item) => {
            const checked =
              ("checked" in item.meta && item.meta?.checked) ?? false;
            const nested = renderItems(item.items, depth + 1);
            return `<div class="checklist-item">
              <label>
                <input type="checkbox" ${checked ? "checked" : ""} />
                <span>${parseLatex(item.content)}</span>
              </label>
              ${nested}
            </div>`;
          })
          .join("")}
        </div>`;
      }

      const tag = style === "ordered" ? "ol" : "ul";

      // const startAttr = meta?.start ? ` start="${meta.start}"` : "";

      // const typeAttr = meta?.counterType
      //   ? ` style="--list-counter-type: ${meta.counterType};"`
      //   : "";

      return `
      <${tag} class="depth-${depth}" style="counter-reset: item ${start ? start - 1 || 1 : ""}; ${counterType ? `--list-counter-type: ${counterType};` : ""}">
      ${items
        .map(
          (item) =>
            `<li>
              ${parseLatex(item.content)}
              ${renderItems(item.items, depth + 1)}
            </li>`,
        )
        .join("")}
      </${tag}>`;
    };

    return `<div class="${styles.list}">${renderItems(items)}</div>`;
  },

  questionsAddCard: (data, _config) => {
    const { instanceId } = data as {
      instanceId: string;
      content: QuestionFormat;
    };
    // Becomes part of a class name, so only plain id characters.
    if (typeof instanceId !== "string" || !/^[\w-]+$/.test(instanceId))
      return "";
    return `<div class="questions-block-${instanceId}"></div>`;
  },

  image: (data, _config) => {
    // SVGs (viewBox only) collapse or render at the 300x150 replaced-element
    // default unless given a definite width, so tag them for the .img-svg rule.
    const storageRefPath = data.file?.storageRefFullPath;
    const storagePath =
      typeof storageRefPath === "string" ? storageRefPath : "";
    const isSvg =
      storagePath.toLowerCase().endsWith(".svg") ||
      (typeof data.url === "string" && data.url.toLowerCase().includes(".svg"));
    const width = typeof data.width === "number" ? data.width : undefined;
    const imageConditions = `${data.stretched && width === undefined ? "img-fullwidth" : ""} ${
      data.withBorder ? "img-border" : ""
    } ${data.withBackground ? "img-bg" : ""} ${data.centerImage ? "img-center" : ""} ${isSvg ? "img-svg" : ""}`;
    const widthStyle =
      width !== undefined ? ` style="width:${width}%;max-width:100%;"` : "";
    const imgClass = _config.image.imgClass ?? "";
    let imageSrc;

    if (data.url) {
      // simple-image was used and the image probably is not uploaded to this server
      // therefore, we use the absolute path provided in data.url
      // so, _config.image.path property is useless in this case!
      imageSrc = data.url;
    } else if (_config.image.path === "absolute") {
      imageSrc = data.file?.url;
    } else {
      imageSrc = _config.image.path?.replace(
        /<(.+)>/,
        (match, p1: string) => data.file?.[p1] ?? "",
      );
    }

    const src = safeUrl(imageSrc);
    if (!src) return "";

    // Prefer richCaption for the figcaption body; fall back to plain caption.
    const rich = (data as { richCaption?: unknown }).richCaption;
    let captionBody = "";
    if (Array.isArray(rich) && rich.length > 0) {
      captionBody = parseLatex(
        renderRichCaptionToHtml(coerceRichCaption(rich)),
      );
    } else if (typeof data.caption === "string" && data.caption.length > 0) {
      captionBody = parseLatex(data.caption);
    }
    const rawAltText =
      typeof data.altText === "string"
        ? data.altText
        : typeof data.caption === "string"
          ? data.caption
          : "";
    const altText = rawAltText
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");

    if (_config.image.use === "img") {
      return `<img class="${imageConditions} ${imgClass}" src="${src}" alt="${altText}"${widthStyle}>`;
    } else if (_config.image.use === "figure") {
      const figureClass = _config.image.figureClass ?? "";
      const figCapClass = _config.image.figCapClass ?? "";

      return `<figure class="${figureClass}"><img class="${imgClass} ${imageConditions}" src="${src}" alt="${altText}"${widthStyle}><figcaption class="${figCapClass}">${captionBody}</figcaption></figure>`;
    }
    return "ERROR DISPLAYING IMAGE";
  },
};

/**
 * Parses EditorJS `OutputData` into an HTML string. Pure and DOM-free, so it runs
 * both server-side (public chapter SSR) and client-side (gated chapters via
 * `Renderer`). Question cards render as empty `.questions-block-<id>` placeholders
 * that `QuestionsHydrator` mounts interactive components into on the client.
 */
export function renderEditorJsToHtml(
  content: OutputData,
  diagnostics = false,
): string {
  const parser = new edjsParser(undefined, customParsers);

  return content.blocks
    .map((block, index) => {
      // Only block types we render ourselves. The parser library's defaults
      // include a "raw" block that outputs its HTML as-is.
      if (!Object.hasOwn(customParsers, block.type)) return "";
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      let blockMarkup = parser.parseBlock(block);
      if (blockMarkup instanceof Error) return "";
      if (
        diagnostics &&
        !["questionsAddCard", "code", "delimiter"].includes(block.type)
      ) {
        const data = block.data as Record<string, unknown>;
        const collect = (value: unknown): string => {
          if (typeof value === "string") return value;
          if (Array.isArray(value)) return value.map(collect).join(" ");
          if (value && typeof value === "object")
            return Object.entries(value)
              .filter(([key]) =>
                [
                  "text",
                  "content",
                  "items",
                  "caption",
                  "title",
                  "message",
                ].includes(key),
              )
              .map(([, child]) => collect(child))
              .join(" ");
          return "";
        };
        const expected =
          block.type === "image"
            ? Array.isArray(data.richCaption) && data.richCaption.length
              ? data.richCaption
                  .map((segment: { text?: string }) => segment.text ?? "")
                  .join("")
              : String(data.caption ?? "")
            : collect(data);
        blockMarkup = `<div data-mcp-field="/blocks/${index}/data" data-mcp-expected="${escapeHtml(expected)}">${blockMarkup}</div>`;
      }

      const alignment = ALIGNABLE_TYPES.has(block.type)
        ? sanitizeAlignment(block.tunes?.alignment)
        : undefined;

      return alignment && alignment !== "left"
        ? `<div style="text-align:${alignment}">${blockMarkup}</div>`
        : blockMarkup;
    })
    .join("");
}
