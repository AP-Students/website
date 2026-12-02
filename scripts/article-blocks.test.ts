import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutputData } from "@editorjs/editorjs";
import {
  dropUndefinedFields,
  revertTableBlocks,
} from "../src/lib/articleBlocks.ts";

const rowsAsMap = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`row${i}`, [`r${i}`]]),
  );

test("revertTableBlocks converts every table, not just the first", () => {
  const data: OutputData = {
    blocks: [
      { type: "table", data: { content: rowsAsMap(2) } },
      { type: "paragraph", data: { text: "between" } },
      { type: "table", data: { content: rowsAsMap(3) } },
    ],
  };

  revertTableBlocks(data);

  assert.deepEqual(data.blocks[0]!.data.content, [["r0"], ["r1"]]);
  assert.deepEqual(data.blocks[2]!.data.content, [["r0"], ["r1"], ["r2"]]);
});

test("revertTableBlocks keeps rows in numeric order past row9", () => {
  const data: OutputData = {
    blocks: [{ type: "table", data: { content: rowsAsMap(12) } }],
  };

  revertTableBlocks(data);

  const order = (data.blocks[0]!.data.content as string[][]).map((r) => r[0]);
  assert.deepEqual(
    order,
    Array.from({ length: 12 }, (_, i) => `r${i}`),
  );
});

test("revertTableBlocks leaves tables already stored as arrays alone", () => {
  const content = [["a", "b"]];
  const data: OutputData = { blocks: [{ type: "table", data: { content } }] };

  revertTableBlocks(data);

  assert.equal(data.blocks[0]!.data.content, content);
});

test("dropUndefinedFields removes the stretched: undefined a pasted table saves", () => {
  const blocks = [
    {
      type: "table",
      data: { withHeadings: false, stretched: undefined, content: [["a"]] },
    },
    { type: "image", data: { file: { url: "x", alt: undefined } } },
  ];

  dropUndefinedFields(blocks);

  assert.deepEqual(blocks, [
    { type: "table", data: { withHeadings: false, content: [["a"]] } },
    { type: "image", data: { file: { url: "x" } } },
  ]);
  assert.equal("stretched" in blocks[0]!.data, false);
});

test("dropUndefinedFields removes undefined array items, but keeps table cells in their columns", () => {
  // eslint-disable-next-line no-sparse-arrays
  const sparse = ["a", , "c"];
  const data = {
    time: undefined,
    blocks: [
      { type: "table", data: { content: [["a", undefined, "c"], sparse] } },
      {
        type: "table",
        data: { content: { row0: [undefined, "b"], row1: undefined } },
      },
      {
        type: "list",
        data: {
          items: [undefined, { content: "x", meta: {}, items: [undefined] }],
        },
      },
      undefined,
    ],
  };

  dropUndefinedFields(data);

  assert.deepEqual(data, {
    blocks: [
      {
        type: "table",
        data: {
          content: [
            ["a", "", "c"],
            ["a", "", "c"],
          ],
        },
      },
      { type: "table", data: { content: { row0: ["", "b"] } } },
      {
        type: "list",
        data: { items: [{ content: "x", meta: {}, items: [] }] },
      },
    ],
  });
});
