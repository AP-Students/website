import React, { useState, useEffect, useRef } from "react";
import katex from "katex";
import type { QuestionFile, QuestionInput } from "@/types/questions";
// Imported where the KaTeX markup is produced, not by the pages that happen to
// render it. Without this sheet KaTeX's MathML copy shows next to the visual
// one ("aa", "R(t)R(t)"), and the FRQ grading and feedback pages only had it
// when the visitor had opened a subject page earlier in the session.
import "katex/dist/katex.min.css";
import "../../../styles/katexStyling.css";
import { decodeEntities, katexMacros } from "../Renderer";
import { observeMathOverflow } from "../mathOverflow";

import { cn, isSvgFileName, parseSvgIntrinsicSize } from "@/lib/utils";
import {
  ORDERED_LIST_CLASSES,
  UNORDERED_LIST_CLASSES,
  sanitizeQuestionRichText,
  questionRichTree,
  type QuestionRichNode,
} from "./richText";

interface Props {
  content: QuestionInput;
  origin?: "question" | "explanation" | "option" | "content";
}

interface FileWrapper {
  file: File;
}

const isImageFileKey = (key: string) =>
  key.startsWith("image/") || key.startsWith("image-");

const isAudioFileKey = (key: string) =>
  key.startsWith("audio/") || key.startsWith("audio-");

// Utility to retrieve a file from IndexedDB based on unique ID
export function getFileFromIndexedDB(
  name: string,
): Promise<FileWrapper | null> {
  return new Promise((resolve) => {
    const dbRequest = indexedDB.open("mediaFilesDB", 3);

    dbRequest.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Create the object store if it doesn't exist
      if (!db.objectStoreNames.contains("mediaFiles")) {
        db.createObjectStore("mediaFiles", { keyPath: "id" });
      }
    };

    dbRequest.onsuccess = () => {
      const db = dbRequest.result;

      const transaction = db.transaction("mediaFiles", "readonly");
      const objectStore = transaction.objectStore("mediaFiles");

      // Use the same unique ID to retrieve the file
      const uniqueId = `file_${name}`;

      const fileRequest = objectStore.get(uniqueId); // Fetch file by its unique ID

      fileRequest.onsuccess = () => {
        const fileBlob = fileRequest.result as
          | FileWrapper
          | Promise<FileWrapper | null>
          | null;
        if (fileBlob) {
          resolve(fileBlob); // Return the file directly
        } else {
          resolve(null); // Return null if no file found
        }
      };

      fileRequest.onerror = () => {
        console.error("Error retrieving file from IndexedDB");
        resolve(null);
      };
    };

    dbRequest.onerror = (error) => {
      console.error("Error opening IndexedDB:", error);
      resolve(null);
    };
  });
}

const FileRenderer: React.FC<{ file: QuestionFile }> = ({ file }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [svgSize, setSvgSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    let url: string | null = null;

    const fetchFile = async () => {
      if (file.url) {
        setObjectUrl(file.url);
        return;
      }

      try {
        const storedFile = await getFileFromIndexedDB(file.key);
        if (storedFile?.file) {
          const blob = storedFile.file;
          url = URL.createObjectURL(blob);
          setObjectUrl(url);
        }
      } catch (error) {
        console.error("Error loading file:", error);
      }
    };

    void fetchFile();

    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  const isSvg = isSvgFileName(file.name) || file.key.startsWith("image-svg");

  // SVGs typically only declare a viewBox (no width/height), so <img> has no
  // intrinsic size to fall back on and can collapse to the browser's 300x150
  // replaced-element default. Fetch the raw markup and derive the aspect
  // ratio so SVGs scale the same way PNG/JPG do instead of a fixed width.
  useEffect(() => {
    setSvgSize(null);
    if (!objectUrl || !isSvg) return;

    const controller = new AbortController();

    fetch(objectUrl, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((markup) => {
        if (!controller.signal.aborted)
          setSvgSize(parseSvgIntrinsicSize(markup));
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error("Error reading SVG dimensions:", error);
      });

    return () => {
      controller.abort();
    };
  }, [objectUrl, isSvg]);

  if (!objectUrl) return null;

  if (isImageFileKey(file.key)) {
    return (
      <div className="my-2 flex w-full justify-center">
        <img
          src={objectUrl}
          alt={file.alt ?? "Uploaded image"}
          loading="lazy"
          className={cn(
            "rounded-md object-contain shadow-sm transition-shadow duration-200 hover:shadow-md",
            isSvg && !svgSize
              ? "h-auto w-full max-w-[450px]"
              : "h-auto max-h-[450px] w-auto max-w-full",
          )}
          style={
            isSvg && svgSize
              ? { aspectRatio: `${svgSize.width} / ${svgSize.height}` }
              : undefined
          }
        />
      </div>
    );
  }

  if (isAudioFileKey(file.key)) {
    return (
      <div className="my-2">
        <audio controls className="w-full max-w-md">
          <source src={objectUrl} type="audio/mpeg" />
          Your browser does not support the audio element.
        </audio>
      </div>
    );
  }

  return null;
};

export function RenderContent({ content, origin }: Props) {
  const renderedContent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = renderedContent.current;
    if (!root) return;
    return observeMathOverflow(root);
  }, [content.value]);
  // Sort files by their order index, default to stable positioning
  const sortedFiles = [...(content.files || [])].sort((a, b) => {
    const orderA = a.order ?? 999;
    const orderB = b.order ?? 999;
    return orderA - orderB;
  });

  const renderedInlineKeys = new Set<string>();

  // Function to search for a matching file based on placeholder string
  const getMatchingFile = (param: string) => {
    const trimmed = param.trim();
    // 1. Check if 1-based index (e.g., [image:1])
    const index = parseInt(trimmed, 10);
    if (!isNaN(index) && index > 0 && index <= sortedFiles.length) {
      return sortedFiles[index - 1];
    }
    // 2. Check if direct file key matches
    const byKey = sortedFiles.find((f) => f.key === trimmed);
    if (byKey) return byKey;
    // 3. Check if filename matches (case-insensitive)
    const byName = sortedFiles.find(
      (f) =>
        f.name.toLowerCase() === trimmed.toLowerCase() ||
        f.name.split(".")[0]?.toLowerCase() === trimmed.toLowerCase(),
    );
    if (byName) return byName;
    return null;
  };

  const renderText = (text: string, keyPrefix: string): React.ReactNode[] =>
    decodeEntities(text)
      .split(/(```[\s\S]*?```|\$@[^$]+\$|\[image:[^\]]+\])/g)
      .map((token, tokenIndex) => {
        if (token.startsWith("```") && token.endsWith("```")) {
          const codeContent = token.slice(3, -3).replace(/^\n/, "");
          return (
            <pre
              key={`${keyPrefix}-code-${tokenIndex}`}
              className="my-2 max-w-full overflow-x-auto whitespace-pre-wrap rounded p-2 font-mono text-sm leading-relaxed text-black"
              style={{
                fontFamily: "'Consolas', monospace",
                backgroundColor: "#f0f0f0",
              }}
            >
              <code>{codeContent}</code>
            </pre>
          );
        } else if (token.startsWith("$@") && token.endsWith("$")) {
          return (
            <span
              key={`${keyPrefix}-latex-${tokenIndex}`}
              data-math-scroll
              style={{ display: "inline-block", maxWidth: "100%", overflow: "visible", verticalAlign: "middle" }}
              dangerouslySetInnerHTML={{
                __html: katex.renderToString(token.slice(2, -1), {
                  throwOnError: false,
                  macros: katexMacros,
                }),
              }}
            ></span>
          );
        } else if (token.startsWith("[image:") && token.endsWith("]")) {
          const param = token.slice(7, -1);
          const matchedFile = getMatchingFile(param);
          if (matchedFile) {
            renderedInlineKeys.add(matchedFile.key);
            return (
              <div
                key={`${keyPrefix}-inline-img-${tokenIndex}`}
                className="my-4 block text-center"
              >
                <FileRenderer file={matchedFile} />
                {matchedFile.alt && (
                  <span className="mt-1 block text-center text-xs italic text-gray-500">
                    {matchedFile.alt}
                  </span>
                )}
              </div>
            );
          }
        }
        return (
          <React.Fragment key={`${keyPrefix}-text-${tokenIndex}`}>
            {token}
          </React.Fragment>
        );
      });

  const renderNode = (node: QuestionRichNode, key: string): React.ReactNode => {
    if (typeof node === "string") return renderText(node, key);
    const children = node.children.map((child, index) =>
      renderNode(child, `${key}-${index}`),
    );
    switch (node.tag) {
      case "table":
        return <div key={key} className="my-3 max-w-full overflow-x-auto" data-table-scroll><table className="w-full border-collapse whitespace-normal text-left">{children}</table></div>;
      case "thead": return <thead key={key}>{children}</thead>;
      case "tbody": return <tbody key={key}>{children}</tbody>;
      case "tfoot": return <tfoot key={key}>{children}</tfoot>;
      case "tr": return <tr key={key}>{children}</tr>;
      case "th": return <th key={key} {...node.attrs} className="border border-gray-300 bg-gray-50 px-3 py-2 font-semibold dark:bg-gray-900">{children}</th>;
      case "td": return <td key={key} {...node.attrs} className="border border-gray-300 px-3 py-2 align-top">{children}</td>;
      case "caption": return <caption key={key}>{children}</caption>;
      case "strong":
        return <strong key={key}>{children}</strong>;
      // `b` and `i` survive the sanitizer's allow-list, and stored content
      // written before it normalized them still carries them, so they are
      // mapped rather than left to fall through the default and lose styling.
      case "b":
        return <strong key={key}>{children}</strong>;
      case "em":
        return <em key={key}>{children}</em>;
      case "i":
        return <em key={key}>{children}</em>;
      case "u":
        return <u key={key}>{children}</u>;
      case "sup":
        return <sup key={key}>{children}</sup>;
      case "sub":
        return <sub key={key}>{children}</sub>;
      // Preflight strips list styling, so the markers have to be asked for.
      case "ul":
        return (
          <ul key={key} className={UNORDERED_LIST_CLASSES}>
            {children}
          </ul>
        );
      case "ol":
        return (
          <ol key={key} className={ORDERED_LIST_CLASSES}>
            {children}
          </ol>
        );
      case "li":
        return <li key={key}>{children}</li>;
      case "mark":
        return (
          <mark
            key={key}
            className="rounded bg-yellow-200 px-0.5 text-gray-950"
          >
            {children}
          </mark>
        );
      case "br":
        return <br key={key} />;
      case "div":
        return <div key={key}>{children}</div>;
      default:
        return <React.Fragment key={key}>{children}</React.Fragment>;
    }
  };

  const safeValue = sanitizeQuestionRichText(content.value);
  const tokens = questionRichTree(safeValue).map((node, index) => renderNode(node, `node-${index}`));

  // Filter out files that were already rendered inline
  const remainingFiles = sortedFiles.filter(
    (file) => !renderedInlineKeys.has(file.key),
  );
  const remainingImages = remainingFiles.filter((file) =>
    isImageFileKey(file.key),
  );
  const remainingAudio = remainingFiles.filter((file) =>
    isAudioFileKey(file.key),
  );

  return (
    <div ref={renderedContent} className="custom-katex my-2 min-w-0 max-w-full whitespace-pre-wrap">
      {/* Render parsed inline block elements */}
      {tokens}

      {/* Render any leftover audio files */}
      {remainingAudio.map((file) => (
        <FileRenderer key={file.key} file={file} />
      ))}

      {/* Render remaining images */}
      {remainingImages.length > 0 && (
        <div className="mt-4">
          {origin === "question" && remainingImages.length >= 2 ? (
            <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
              {remainingImages.map((file, idx) => {
                const isThirdOfThree =
                  remainingImages.length === 3 && idx === 2;
                return (
                  <div
                    key={file.key}
                    className={cn(
                      "flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50/40 p-2 shadow-sm",
                      isThirdOfThree &&
                        "w-full sm:col-span-2 sm:mx-auto sm:max-w-2xl",
                    )}
                  >
                    <FileRenderer file={file} />
                    {file.alt && (
                      <span className="mt-1 block text-center text-xs italic text-gray-500">
                        {file.alt}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {remainingImages.map((file) => (
                <div key={file.key} className="flex flex-col items-center">
                  <FileRenderer file={file} />
                  {file.alt && (
                    <span className="mt-1 block text-center text-xs italic text-gray-500">
                      {file.alt}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
