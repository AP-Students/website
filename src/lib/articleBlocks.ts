import type { OutputData } from "@editorjs/editorjs";

/**
 * Firestore can't store nested arrays, so a table block's rows are saved as a
 * map (`{ row0: [...], row1: [...] }`). Turns every table in `data` back into
 * the array of rows EditorJS and the renderer expect, in place.
 *
 * Rows are ordered by their number, not by key: a plain string sort put
 * `row10` before `row2` and shuffled any table longer than ten rows.
 */
export function revertTableBlocks(data: OutputData | null | undefined): void {
  // Tolerates a missing document body: the public page now runs this on
  // whatever IndexedDB hands back, and a bad cache entry must not throw.
  for (const block of data?.blocks ?? []) {
    if (block.type !== "table") continue;

    const blockData = block.data as { content?: unknown };
    const content = blockData.content;
    if (!content || typeof content !== "object" || Array.isArray(content)) {
      continue;
    }

    const rows = content as Record<string, unknown>;
    blockData.content = Object.keys(rows)
      .sort((a, b) => rowNumber(a) - rowNumber(b))
      .map((key) => rows[key]);
  }
}

function rowNumber(key: string): number {
  const match = /^row(\d+)$/.exec(key);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * Removes every `undefined` value, in place, at any depth. Firestore rejects
 * the whole write over a single one ("Unsupported field value: undefined"),
 * and EditorJS tools emit them: a table pasted from Google Docs or Word saves
 * `stretched: undefined`, and can leave missing cells in its rows.
 *
 * Object keys holding `undefined` are deleted. Array items that are
 * `undefined`, and holes in sparse arrays, are removed. Missing table cells
 * become `""` instead, so the table keeps its shape.
 *
 * Only for plain JSON-like data such as EditorJS output; it walks into any
 * object, so don't hand it Dates or Firestore sentinels.
 */
export function dropUndefinedFields(value: unknown): void {
  if (Array.isArray(value)) {
    // Backwards, so removing an item doesn't skip the next one. A plain loop,
    // not forEach: forEach skips holes, and Firestore rejects those too.
    for (let index = value.length - 1; index >= 0; index--) {
      if (value[index] === undefined) value.splice(index, 1);
      else dropUndefinedFields(value[index]);
    }
    return;
  }

  if (!value || typeof value !== "object") return;

  emptyMissingTableCells(value);

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) {
      delete record[key];
    } else {
      dropUndefinedFields(record[key]);
    }
  }
}

/**
 * Sets every `undefined` cell of a table block to `""`. Handles rows as an
 * array and as the `{ row0: [...] }` map `processTable` saves.
 */
function emptyMissingTableCells(value: object): void {
  const block = value as { type?: unknown; data?: { content?: unknown } };
  if (block.type !== "table") return;
  const content = block.data?.content;
  if (!content || typeof content !== "object") return;

  const rows = Array.isArray(content)
    ? (content as unknown[])
    : Object.values(content as Record<string, unknown>);
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    for (let index = 0; index < row.length; index++) {
      if (row[index] === undefined) row[index] = "";
    }
  }
}
