"use client";
import { redirectManagedImport } from "@/lib/managedImport";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { type OutputData } from "@editorjs/editorjs";
import Editor, { type EditorHandle } from "./Editor";
import { cn } from "@/lib/utils";
import { ChevronDown, ClipboardCopy, Upload } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { db } from "@/lib/firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { getUser, getUserAccess } from "@/components/hooks/users";
import { Save } from "lucide-react";
import { type QuestionFormat } from "@/types/questions";
import Renderer from "./Renderer";
import {
  processQuestions,
  processTable,
  revertTableObjectToArray,
} from "./FetchArticleFunctions";
import { sanitizeAlignment } from "./alignment";
import { dropUndefinedFields } from "@/lib/articleBlocks";
import { Blocker } from "@/app/admin/subject/navigation-block";
import { AutosaveStatus } from "@/app/admin/subject/autosave-status";
import { useAutosave } from "@/components/hooks/useAutosave";
import { Button } from "@/components/ui/button";
import { usePathname } from "next/navigation";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

// Handles undefined properties in ordered lists' meta data
// undefined start property occurs when nested item is created
// undefined counterType property occurs when switching between ordered and unordered lists
function cleanUndefined(obj: unknown) {
  if (Array.isArray(obj)) {
    obj.forEach(cleanUndefined);
  } else if (obj && typeof obj === "object") {
    if ("meta" in obj && obj.meta && typeof obj.meta === "object") {
      const meta = obj.meta as { start?: number; counterType?: string };
      if (meta.start === undefined) {
        delete meta.start;
      }
      if (meta.counterType === undefined) {
        delete meta.counterType;
      }
    }

    // Recursively clean all nested properties
    Object.values(obj).forEach(cleanUndefined);
  }
}

interface ArticleData {
  id: string;
  createdAt: { seconds: number; nanoseconds: number };
  author: string;
  title: string;
  data: OutputData;
}

function ArticleCreator({ className }: { className?: string }) {
  // Needs 2 seperate data states, otherwise there will be constant rendering in the editor => impossible to edit
  const [initialData, setInitialData] = useState<OutputData>({
    time: Date.now(),
    blocks: [
      {
        id: "vN7jsMIAZd",
        type: "header",
        data: { text: "Enter title here...", level: 1 },
      },
      {
        id: "y5P_E6yFAY",
        type: "header",
        data: { text: "Enter a subheader...", level: 2 },
      },
      {
        id: "R0mt9g_qT4",
        type: "paragraph",
        data: { text: "This is some text..." },
      },
    ],
    version: "2.30.2",
  });

  const [data, setData] = useState<OutputData>({
    time: Date.now(),
    blocks: [
      {
        id: "vN7jsMIAZd",
        type: "header",
        data: { text: "Enter title here...", level: 1 },
      },
      {
        id: "y5P_E6yFAY",
        type: "header",
        data: { text: "Enter a subheader...", level: 2 },
      },
      {
        id: "R0mt9g_qT4",
        type: "paragraph",
        data: { text: "This is some text..." },
      },
    ],
    version: "2.30.2",
  });

  const pathname = usePathname() ?? "";
  const pathParts = pathname.split("/").slice(-4);
  const subject = pathParts[0]!;
  const unit = pathParts[1]!;
  const chapter = pathParts[3]!;

  const [chapterLoading, setChapterLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const userAccess = await getUserAccess();
      if (userAccess && (userAccess === "admin" || userAccess === "member")) {
        const docRef = doc(
          db,
          "subjects",
          subject,
          "units",
          unit,
          "chapters",
          chapter,
        );
        const docSnap = await getDoc(docRef);
        const managed = docSnap.data() as { revisionManaged?: boolean; mcpImportId?: string } | undefined;
        if (redirectManagedImport(managed, true)) return;
        const articleData = docSnap.data() as ArticleData | undefined;
        const editorData = articleData?.data;
        setAuthor(articleData?.author ?? "");

        // A chapter added on the subject page has no content until its first
        // save, so it starts from the template above. Reading `.blocks` off the
        // missing data threw, and the chapter never finished loading.
        if (editorData) {
          revertTableObjectToArray(editorData);
          setInitialData(editorData);
          setData(editorData);
        }
        setChapterLoading(false);
      }
    })().catch((error) => {
      console.error("Error fetching data:", error);
      setLoadError(
        error instanceof Error
          ? `Could not load this chapter: ${error.message}`
          : "Could not load this chapter.",
      );
    });
  }, [chapter, subject, unit]);

  // Writes the draft it is handed, and throws so the autosave status reports a
  // failure instead of an alert interrupting the author every few seconds.
  const saveArticle = async (articleDraft: {
    author: string;
    data: OutputData;
  }) => {
    const user = await getUser();

    if (!user || (user.access !== "admin" && user.access !== "member")) {
      throw new Error("User is not authorized to perform this action.");
    }

    const newArticle = {
      id: uuidv4(),
      createdAt: new Date(),
      author: articleDraft.author,
      // From this editor's route, like `docRef` below, not `window.location`:
      // a save that finishes after the author has left (Back pressed while it
      // was waiting) would otherwise be titled after the page they went to.
      title: pathParts.slice(-3).join("/"),
      // The block processing below rewrites blocks in place: a table's rows
      // become an object. Done on the live state, a second save of the same
      // draft, which is what Retry is, handed that object to `processTable`
      // and threw on `reduce`.
      data: structuredClone(articleDraft.data),
    };

    try {
      const docRef = doc(
        db,
        "subjects",
        subject,
        "units",
        unit,
        "chapters",
        chapter,
      );

      // Traverse through data to find QuestionFormat[] arrays
      const updatedDataBlocks = await Promise.all(
        newArticle.data.blocks.map(async (block) => {
          // because of .type, its inferable that block.data is of an questions, so you can assert .data.questions as QuestionFormat[]
          /* eslint-disable */
          if (block.tunes && "alignment" in block.tunes) {
            const alignment = sanitizeAlignment(block.tunes.alignment);
            if (alignment && alignment !== "left") {
              block.tunes.alignment = alignment;
            } else {
              delete block.tunes.alignment;
            }
          }

          if (block.type === "questionsAddCard") {
            const updatedQuestions = await processQuestions(
              block.data.questions as QuestionFormat[],
            );
            block.data.questions = updatedQuestions;
            return block;
          }

          if (block.type === "table") {
            const updatedTable = await processTable(block.data);
            block.data.content = updatedTable;
            return block;
          }

          if (block.type === "list") {
            // console.dir("before", block.data.meta);
            // cleanUndefined(block);
            // console.dir("after", block.data.meta);

            if (block.data.meta.start === undefined) {
              delete block.data.meta.start;
            }
            if (block.data.meta.counterType === undefined) {
              block.data.meta.counterType = "numeric";
            }

            return block;
            // return JSON.parse(JSON.stringify(block)) as OutputBlockData;
          }

          return block; // If not a questions block, return original block
        }),
      );

      /* eslint-enable */

      newArticle.data.blocks = updatedDataBlocks;
      // A pasted table saves `stretched: undefined`, and Firestore rejects
      // the whole chapter over it. Only `data`: `createdAt` is a Date.
      dropUndefinedFields(newArticle.data);
      await setDoc(docRef, newArticle);
    } catch (error) {
      console.error("Error saving article:", error);
      throw error;
    }
  };

  const [author, setAuthor] = useState<string>("");

  const draft = useMemo(() => ({ author, data }), [author, data]);

  const autosave = useAutosave({
    value: draft,
    save: saveArticle,
    enabled: !chapterLoading,
    // EditorJS stamps a fresh `time` on every output, so comparing it would
    // make each editor callback look like an edit.
    serialize: (articleDraft) =>
      JSON.stringify({
        author: articleDraft.author,
        blocks: articleDraft.data.blocks,
      }),
  });

  const editorHandleRef = useRef<EditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pastedJson, setPastedJson] = useState<string>("");
  const [importPanelOpen, setImportPanelOpen] = useState<boolean>(false);

  const handleUploadEditorData = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    try {
      const fileText = await file.text();
      const parsed = JSON.parse(fileText) as unknown;
      await editorHandleRef.current?.importData(parsed);
    } catch (error) {
      console.error("Error importing editor data:\n", error);
      alert("Failed to import JSON data.\n" + String(error));
    }
  };

  const handleImportPastedJson = async () => {
    if (!pastedJson.trim()) {
      alert("Paste JSON text first.");
      return;
    }

    try {
      const parsed = JSON.parse(pastedJson) as unknown;
      await editorHandleRef.current?.importData(parsed);
    } catch (error) {
      console.error("Error importing pasted JSON:\n", error);
      alert("Failed to parse pasted JSON.\n" + String(error));
    }
  };

  return (
    <>
      {autosave.hasUnsavedChanges && <Blocker onLeave={autosave.flush} />}

      <div className="flex items-end justify-between gap-2">
        <div className="grid w-full max-w-sm items-center gap-1.5">
          <Label htmlFor="author">Author</Label>
          <Input
            type="text"
            id="author"
            placeholder="Lance"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
        </div>
        {!chapterLoading && (
          <div className="flex items-center gap-3">
            <AutosaveStatus
              status={autosave.status}
              error={autosave.error}
              onRetry={() => void autosave.saveNow()}
            />
            <Button
              className="bg-blue-500 hover:bg-blue-600"
              onClick={() => void autosave.saveNow()}
              disabled={autosave.status === "saving"}
            >
              <Save className="mr-2" /> Save Changes
            </Button>
          </div>
        )}
      </div>

      <div className="mb-4 w-full rounded-sm border">
        <button
          aria-expanded={importPanelOpen}
          className="flex w-full items-center justify-between p-3 text-left text-sm font-medium"
          onClick={() => setImportPanelOpen((open) => !open)}
          type="button"
        >
          Import / Export JSON
          <ChevronDown
            className={cn(
              "size-4 transition-transform",
              importPanelOpen && "rotate-180",
            )}
          />
        </button>

        {importPanelOpen && (
          <div className="border-t p-3">
            <div className="mb-4 flex flex-wrap gap-2">
              <button
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "rounded-sm pl-3",
                )}
                onClick={() =>
                  void editorHandleRef.current?.copyDataToClipboard()
                }
                type="button"
              >
                <ClipboardCopy className="mr-1" />
                Copy Data to Clipboard
              </button>

              <button
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "rounded-sm pl-3",
                )}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                <Upload className="mr-1" />
                Upload JSON
              </button>
            </div>

            <input
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => void handleUploadEditorData(event)}
              ref={fileInputRef}
              type="file"
            />

            <label
              className="mb-2 block text-sm font-medium"
              htmlFor="pasted-editor-json"
            >
              Paste raw Editor JSON
            </label>
            <textarea
              className="min-h-40 w-full rounded-sm border p-2 font-mono text-xs"
              id="pasted-editor-json"
              onChange={(event) => setPastedJson(event.target.value)}
              placeholder='Paste JSON from "Copy Data to Clipboard" here'
              value={pastedJson}
            />
            <div className="mt-2 flex justify-end">
              <button
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "rounded-sm",
                )}
                onClick={() => void handleImportPastedJson()}
                type="button"
              >
                Import Pasted JSON
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={cn("grid grid-cols-1 pb-8 sm:grid-cols-2", className)}>
        {/* Left column: Editor */}
        <div className="rounded-md border p-4">
          {/* Mounted once the chapter has loaded, never before. Mounting on the
              template and swapping the content in made EditorJS tear down an
              instance that was still starting, and that instance could finish
              afterwards and paint the template over the real article. With
              autosave, one keystroke there would overwrite the stored chapter. */}
          {chapterLoading ? (
            <p className="text-sm text-muted-foreground">
              {loadError ?? "Loading chapter..."}
            </p>
          ) : (
            <Editor
              ref={editorHandleRef}
              content={initialData}
              setData={setData}
            />
          )}
        </div>

        {/* Right column: Renderer */}
        <div className="px-8">
          <div className="pb-8 pt-4 opacity-50">Preview:</div>
          <Renderer content={data} />
        </div>
      </div>
    </>
  );
}

export default ArticleCreator;
