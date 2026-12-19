/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The target-typed commands (Direct Layout MN-3) against the REAL engine:
// each through the registry on its target — a text range, a picture frame,
// a table cell, a page — its effect read back from the engine, one undo
// step where it writes. The panels a command opens are stood in for by
// their show commands (the headless editor mounts no panel), which record
// what opened.

import { afterEach, describe, expect, mock, test } from "bun:test";

import { imageContentLevelOf } from "@paged-media/shell";
import type { ElementId } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";

import type { HeadlessEditor } from "./harness";

// The Apply master form is the browser's: what it is asked is recorded
// (as tests/headless/commands-core-doors.test.ts records it).
const asked: Array<{ op: string | null; prefill: Record<string, unknown> }> =
  [];
const dialog = await import("../../src/commands/core-command-dialog");
mock.module("../../src/commands/core-command-dialog", () => ({
  ...dialog,
  openCoreCommand: (
    _scope: unknown,
    op: string | null,
    prefill: Record<string, unknown> = {},
  ) => void asked.push({ op, prefill }),
}));
const { createHeadlessEditor } = await import("./harness");
const { editorObjectsOf } = await import("../../src/document/object-model");
const { textDoorOf } = await import("../../src/commands/text-format-commands");
const { documentMapLens } =
  await import("../../src/panels/pages/document-map-lens");
const { requestedCommentTarget } =
  await import("../../src/panels/review/comment-request");
const { pickedLink } = await import("../../src/panels/structure/link-focus");

let ed: HeadlessEditor | null = null;
afterEach(async () => {
  await ed?.dispose();
  ed = null;
});

/** Stand-ins for the panels' show commands, recording what opened. */
function panels(e: HeadlessEditor, ids: readonly string[]): string[] {
  const shown: string[] = [];
  for (const id of ids)
    e.registries.commands.register({
      id: `paged.panel.show.${id}`,
      title: id,
      handler: () => {
        shown.push(id);
      },
    });
  return shown;
}

/** A property's value as the engine reads it (`requestGet`). */
async function get(
  e: HeadlessEditor,
  address: string,
  path: string,
): Promise<unknown> {
  const r = (await e.send({
    kind: "requestGet",
    payload: { address, path },
  })) as { payload?: { value?: { value?: unknown } | null } };
  return r.payload?.value?.value ?? null;
}

async function undo(e: HeadlessEditor) {
  await e.invoke("paged.editor.undo");
  await e.idle();
}

/** A blank page with a text frame holding "Hello world"; "Hello" selected. */
async function withText() {
  const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
  await e.invoke("paged.insert.textFrame");
  await e.idle();
  const storyId = (
    (await e.dump()).collections.stories as Array<{ selfId: string }>
  )[0]!.selfId;
  await e.client.mutate({
    op: "insertText",
    args: { storyId, offset: 0, text: "Hello world" },
  } as never);
  await e.idle();
  e.state.contentSelection.setContentSelection({ storyId, start: 0, end: 5 });
  const door = textDoorOf({
    client: e.client as never,
    getSelection: () => e.state.contentSelection.contentSelection,
  });
  return { e, storyId, read: (path: string) => door.read(path) };
}

describe("the text target", () => {
  test("Clear local overrides takes the range's own values off, one undo step", async () => {
    covers("command:paged.text.clearLocalOverrides");
    const { e, read } = await withText();
    const plain = await read("characterFontStyle");
    await e.invoke("paged.text.bold");
    await e.idle();
    expect(await read("characterFontStyle")).not.toEqual(plain);
    const overridden = await e.dump();
    await e.invoke("paged.text.clearLocalOverrides");
    await e.idle();
    expect(e.problems()).toEqual([]);
    expect(await read("characterFontStyle")).toEqual(plain);
    await undo(e);
    expect(dumpDiff(overridden, await e.dump())).toEqual([]);
    // Nothing left to clear: said, nothing written.
    await e.invoke("paged.editor.redo");
    await e.idle();
    const cleared = await e.dump();
    await e.invoke("paged.text.clearLocalOverrides");
    await e.idle();
    expect(e.problems().map((p) => p.severity)).toEqual(["info"]);
    expect(dumpDiff(cleared, await e.dump())).toEqual([]);
  });

  test("Apply style puts a paragraph style on the paragraph, one undo step", async () => {
    covers("command:paged.text.applyStyle");
    const { e, read } = await withText();
    await e.client.mutate({
      op: "createParagraphStyle",
      args: { name: "Heading" },
    } as never);
    await e.idle();
    const styles = await e.client.collection<{ selfId: string; name: string }>(
      "paragraphStyles",
    );
    const heading = styles.find((s) => s.name === "Heading")!;
    const before = await e.dump();
    // A caret applies it to its paragraph.
    const sel = e.state.contentSelection.contentSelection!;
    e.state.contentSelection.setContentSelection({ ...sel, start: 2, end: 2 });
    await e.invoke("paged.text.applyStyle", {
      kind: "paragraph",
      styleId: heading.selfId,
    });
    await e.idle();
    expect(e.problems()).toEqual([]);
    e.state.contentSelection.setContentSelection({ ...sel, start: 0, end: 5 });
    expect(await read("appliedParagraphStyle")).toBe(heading.selfId);
    await undo(e);
    expect(dumpDiff(before, await e.dump())).toEqual([]);
    // A style the document does not have is refused in words.
    await e.invoke("paged.text.applyStyle", {
      kind: "character",
      styleId: "CharacterStyle/none",
    });
    expect(e.problems().map((p) => p.severity)).toEqual(["error"]);
  });

  test("Explain formatting, Why this break and Comment on text open their panels on the text", async () => {
    covers(
      "command:paged.text.explainFormatting",
      "command:paged.text.whyThisBreak",
      "command:paged.comments.commentOnText",
    );
    const { e, storyId } = await withText();
    const shown = panels(e, [
      "paged.xray",
      "paged.typography",
      "paged.comments",
    ]);
    await e.invoke("paged.text.explainFormatting");
    await e.invoke("paged.text.whyThisBreak");
    await e.invoke("paged.comments.commentOnText");
    expect(shown).toEqual(["paged.xray", "paged.typography", "paged.comments"]);
    expect(
      requestedCommentTarget(
        e.editor.scope,
        e.state.selection.elementSelection,
        e.state.contentSelection.contentSelection,
      ),
    ).toEqual({ kind: "text", storyId, start: 0, end: 5 });
    // A caret is no range to comment on.
    const sel = e.state.contentSelection.contentSelection!;
    e.state.contentSelection.setContentSelection({ ...sel, end: 0 });
    expect(
      e.registries.commands.applicability?.("paged.comments.commentOnText"),
    ).toMatchObject({ state: "disabled" });
  });

  test("Make text editable selects the frame holding the text and opens the Template panel", async () => {
    covers("command:paged.template.makeTextEditable");
    const { e } = await withText();
    const shown = panels(e, ["paged.template"]);
    await e.invoke("paged.template.makeTextEditable");
    await e.idle();
    expect(shown).toEqual(["paged.template"]);
    expect(e.state.contentSelection.contentSelection).toBeNull();
    expect(e.state.selection.elementSelection.map((id) => id.kind)).toEqual([
      "textFrame",
    ]);
  });
});

/** A 1 × 1 PNG. */
const PNG = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120,
  218, 99, 100, 96, 248, 95, 15, 0, 2, 135, 1, 128, 235, 71, 186, 146, 0, 0, 0,
  0, 73, 69, 78, 68, 174, 66, 96, 130,
];

/** A 228 × 128 pt frame showing a 1 × 1 picture, selected. */
async function withPicture() {
  const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
  const page = (
    (await e.dump()).collections.pages as Array<{ selfId: string }>
  )[0]!.selfId;
  const made = await e.client.executeScript(
    `const f = paged.insertFrame(${JSON.stringify(page)}, [72, 72, 200, 300]);
     paged.replaceImageBytes(f, ${JSON.stringify(PNG)});
     console.log(f);`,
  );
  expect(made.error).toBeNull();
  await e.idle();
  const address = made.output[0]!.replace(/^\[log\] /, "");
  const id = editorObjectsOf(e.editor.scope).model.elementIdOf!(
    address,
  ) as ElementId;
  await e.select([id]);
  return { e, address, id };
}

describe("the picture target", () => {
  test("Fit image and Fill frame fit the picture with the engine's fitting, one undo step each", async () => {
    covers("command:paged.picture.fitImage", "command:paged.picture.fillFrame");
    const { e, address } = await withPicture();
    const scale = async () =>
      (
        (await get(e, address, "imageContentTransform")) as number[] | null
      )?.[0];
    for (const [command, expected] of [
      ["paged.picture.fitImage", 128],
      ["paged.picture.fillFrame", 228],
    ] as const) {
      const before = await e.dump();
      await e.invoke(command);
      await e.idle();
      expect({ command, problems: e.problems() }).toEqual({
        command,
        problems: [],
      });
      expect({ command, scale: Math.round((await scale()) ?? 0) }).toEqual({
        command,
        scale: expected,
      });
      await undo(e);
      expect({ command, undone: dumpDiff(before, await e.dump()) }).toEqual({
        command,
        undone: [],
      });
    }
  });

  test("DL-08.14 — Paper fold's picture cropped, entered and left for its frame, then Remove picture: the empty frame keeps its bounds and wrap, and one undo brings the cropped picture back", async () => {
    covers("command:paged.picture.remove");
    const { e, address, id } = await withPicture();
    // Cropped: the picture scaled up and moved inside the frame, which
    // wraps the text around it.
    for (const [path, value] of [
      [
        "imageContentTransform",
        { type: "transform", value: [300, 0, 0, 300, 20, -40] },
      ],
      ["frameTextWrapMode", { type: "text", value: "BoundingBoxTextWrap" }],
    ] as const) {
      const r = await e.client.mutate({
        op: "set",
        args: { address, path, value },
      } as never);
      expect(r.kind).toBe("mutationApplied");
    }
    await e.idle();
    const entered: unknown[] = [];
    imageContentLevelOf(e.editor.scope).wire({
      client: e.client,
      onCommitted: () => {},
      descend: () => {},
      enter: async (frame) => {
        entered.push(frame);
        return true;
      },
    });
    // In the image, and back out to its frame.
    await e.invoke("paged.picture.crop");
    expect(entered).toEqual([id]);
    await e.select([id]);
    const cropped = await e.dump();
    const bounds = await get(e, address, "frameBounds");
    const wrap = await get(e, address, "frameTextWrapMode");
    // The last two actions tell the surviving empty frame from deleting it.
    expect(
      e.registries.commands.applicability?.("paged.picture.remove"),
    ).toEqual({ state: "here" });
    await e.invoke("paged.picture.remove");
    await e.idle();
    expect(e.problems()).toEqual([]);
    expect({
      bounds: await get(e, address, "frameBounds"),
      wrap: await get(e, address, "frameTextWrapMode"),
      picture: await get(e, address, "imageContentTransform"),
    }).toEqual({ bounds, wrap, picture: null });
    // An empty frame has no picture to remove.
    expect(
      e.registries.commands.applicability?.("paged.picture.remove")?.state,
    ).toBe("disabled");
    await undo(e);
    expect(dumpDiff(cropped, await e.dump())).toEqual([]);
    expect(await get(e, address, "imageContentTransform")).toEqual([
      300, 0, 0, 300, 20, -40,
    ]);
  });

  test("Crop, Replace image, Edit image, Explain image, Show in Links and Edit frame path act on the one picture", async () => {
    covers(
      "command:paged.picture.crop",
      "command:paged.picture.editImage",
      "command:paged.picture.replace",
      "command:paged.picture.explain",
      "command:paged.links.showInLinks",
      "command:paged.object.editFramePath",
      "command:paged.object.explainSelection",
    );
    const { e, id } = await withPicture();
    const shown = panels(e, ["paged.xray", "paged.links"]);
    const entered: unknown[] = [];
    const descended: unknown[] = [];
    imageContentLevelOf(e.editor.scope).wire({
      client: e.client,
      onCommitted: () => {},
      descend: (frame) => void descended.push(frame),
      enter: async (frame) => {
        entered.push(frame);
        return true;
      },
    });
    await e.invoke("paged.picture.crop");
    expect(entered).toEqual([id]);
    // Edit image goes one level below the content, where the frame-level
    // control's Edit goes, and only with a module that edits pictures.
    expect(
      e.registries.commands.applicability?.("paged.picture.editImage"),
    ).toEqual({
      state: "disabled",
      reason: "Edit image needs the Image module.",
    });
    const pixels = e.registries.editContexts.register({
      type: "test.pixels",
      entry: "doubleClick",
      label: "Pixels",
      editsPlacedImages: true,
      matches: () => false,
    });
    await e.invoke("paged.picture.editImage");
    expect(descended).toEqual([id]);
    pixels.dispose();
    await e.invoke("paged.picture.replace");
    expect(e.opened).toContainEqual({
      kind: "filePicker",
      detail: `relink:${String((id as unknown as { id: string }).id)}`,
    });
    await e.invoke("paged.picture.explain");
    await e.invoke("paged.object.explainSelection");
    await e.invoke("paged.links.showInLinks");
    expect(shown).toEqual(["paged.xray", "paged.xray", "paged.links"]);
    expect(pickedLink(e.editor.scope)).toBe(
      String((id as unknown as { id: string }).id),
    );
    await e.invoke("paged.object.editFramePath");
    expect(e.state.selection.pathEditMode).toBe(true);
    // Nothing selected: each says why.
    await e.select([]);
    for (const command of [
      "paged.picture.fitImage",
      "paged.picture.crop",
      "paged.object.editFramePath",
      "paged.object.explainSelection",
    ])
      expect({
        command,
        state: e.registries.commands.applicability?.(command)?.state,
      }).toEqual({ command, state: "disabled" });
  });
});

/** A blank page with a 4 × 3 table, the caret in A1. */
async function withTable() {
  const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
  const outcome = (await e.invoke("paged.insert.table")) as {
    createdId: { id: { story_id: string; table_id: string } };
  };
  await e.idle();
  const { story_id: storyId, table_id: tableId } = outcome.createdId.id;
  const table = `table:${tableId}`;
  const count = async (path: "tableRowCount" | "tableColumnCount") =>
    Math.round(Number(await get(e, table, path)));
  return { e, storyId, tableId, table, count };
}

describe("the table cell target", () => {
  test("rows and columns go in above, below, left and right of the cell and come out again, one undo step each", async () => {
    covers(
      "command:paged.table.insertRowAbove",
      "command:paged.table.insertRowBelow",
      "command:paged.table.insertColumnLeft",
      "command:paged.table.insertColumnRight",
      "command:paged.table.deleteRow",
      "command:paged.table.deleteColumn",
    );
    const { e, count } = await withTable();
    const rows = await count("tableRowCount");
    const cols = await count("tableColumnCount");
    for (const [command, path, delta] of [
      ["paged.table.insertRowAbove", "tableRowCount", 1],
      ["paged.table.insertRowBelow", "tableRowCount", 1],
      ["paged.table.insertColumnLeft", "tableColumnCount", 1],
      ["paged.table.insertColumnRight", "tableColumnCount", 1],
      ["paged.table.deleteRow", "tableRowCount", -1],
      ["paged.table.deleteColumn", "tableColumnCount", -1],
    ] as const) {
      const before = await e.dump();
      const was = path === "tableRowCount" ? rows : cols;
      await e.invoke(command);
      await e.idle();
      expect({ command, problems: e.problems() }).toEqual({
        command,
        problems: [],
      });
      expect({ command, n: await count(path) }).toEqual({
        command,
        n: was + delta,
      });
      await undo(e);
      expect({ command, undone: dumpDiff(before, await e.dump()) }).toEqual({
        command,
        undone: [],
      });
    }
  });

  test("Fit row to content, Distribute columns and Apply cell style write the cell's table", async () => {
    covers(
      "command:paged.table.fitRowToContent",
      "command:paged.table.distributeColumns",
      "command:paged.table.applyCellStyle",
    );
    const { e, storyId, tableId, table } = await withTable();
    await e.client.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "setRowHeight",
            args: { storyId, tableId, row: 0, height: 200, autoGrow: false },
          },
          {
            op: "setColumnWidth",
            args: { storyId, tableId, col: 0, width: 40 },
          },
        ],
      },
    } as never);
    await e.idle();
    await e.invoke("paged.table.fitRowToContent");
    await e.idle();
    expect(Number(await get(e, table, "rows[0].height"))).toBeLessThan(200);
    await e.invoke("paged.table.distributeColumns");
    await e.idle();
    const widths = await Promise.all(
      [0, 1, 2].map(async (c) =>
        Number(await get(e, table, `columns[${c}].width`)),
      ),
    );
    expect(new Set(widths.map((w) => w.toFixed(3))).size).toBe(1);
    await e.client.mutate({
      op: "createCellStyle",
      args: { name: "Total" },
    } as never);
    await e.idle();
    const style = (
      await e.client.collection<{ selfId: string; name: string }>("cellStyles")
    ).find((s) => s.name === "Total")!;
    await e.invoke("paged.table.applyCellStyle", { styleId: style.selfId });
    await e.idle();
    expect(e.problems()).toEqual([]);
    expect(await get(e, `cell:${tableId}/0,0`, "appliedCellStyle")).toBe(
      style.selfId,
    );
  });

  test("Edit cell text, Select cell, Cell options and Table formatting reach the cell", async () => {
    covers(
      "command:paged.table.editCellText",
      "command:paged.table.selectCell",
      "command:paged.table.cellOptions",
      "command:paged.table.formatting",
    );
    const { e, storyId, tableId } = await withTable();
    const shown = panels(e, ["paged.table", "paged.table-styles"]);
    await e.invoke("paged.table.cellOptions");
    await e.invoke("paged.table.formatting");
    expect(shown).toEqual(["paged.table", "paged.table-styles"]);
    await e.invoke("paged.table.editCellText", {
      storyId,
      tableId,
      row: 1,
      col: 2,
    });
    expect(e.state.contentSelection.contentSelection).toMatchObject({
      storyId,
      start: 0,
      end: 0,
      cell: { tableId, row: 1, col: 2 },
    });
    await e.invoke("paged.table.selectCell");
    expect(e.state.contentSelection.contentSelection).toBeNull();
    expect(e.opened).toContainEqual({
      kind: "tableCell",
      detail: { storyId, tableId, row: 1, col: 2 },
    });
    // No caret in a cell, no cell selected: the commands say why.
    expect(
      e.registries.commands.applicability?.("paged.table.insertRowBelow"),
    ).toMatchObject({ state: "disabled" });
  });

  test("Select › row, column and table select cell ranges by the table's size, and write nothing", async () => {
    covers(
      "command:paged.table.selectRow",
      "command:paged.table.selectColumn",
      "command:paged.table.selectTable",
    );
    const { e, storyId, tableId, count } = await withTable();
    const before = await e.dump();
    const rows = await count("tableRowCount");
    const cols = await count("tableColumnCount");
    expect(rows > 1 && cols > 1).toBe(true);
    const at = { storyId, tableId, row: 1, col: 1 };
    for (const id of [
      "paged.table.selectRow",
      "paged.table.selectColumn",
      "paged.table.selectTable",
    ]) {
      // From the caret in the cell, as the cell's menu is opened: each
      // selection takes the caret out of the text.
      e.state.contentSelection.setContentSelection({
        storyId,
        start: 0,
        end: 0,
        affinity: false,
        cell: { tableId, row: 1, col: 1 },
      } as never);
      await e.invoke(id, at);
      expect(e.state.contentSelection.contentSelection).toBeNull();
    }
    await e.idle();
    expect(e.problems()).toEqual([]);
    expect(
      e.opened.filter((o) => o.kind === "tableCell").map((o) => o.detail),
    ).toEqual([
      { ...at, col: 0, focus: { row: 1, col: cols - 1 } },
      { ...at, row: 0, focus: { row: rows - 1, col: 1 } },
      { ...at, row: 0, col: 0, focus: { row: rows - 1, col: cols - 1 } },
    ]);
    expect(dumpDiff(before, await e.dump())).toEqual([]);
  });
});

describe("the page target", () => {
  test("Add page after puts a page after the named page, one undo step", async () => {
    covers("command:paged.page.addPageAfter");
    const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
    await e.invoke("paged.insert.newPage");
    await e.idle();
    const pages = async () =>
      ((await e.dump()).collections.pages as Array<{ selfId: string }>).map(
        (p) => p.selfId,
      );
    const [first, second] = await pages();
    const before = await e.dump();
    await e.invoke("paged.page.addPageAfter", { pageId: first });
    await e.idle();
    expect(e.problems()).toEqual([]);
    const ids = await pages();
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(first);
    expect(ids[2]).toBe(second);
    await undo(e);
    expect(dumpDiff(before, await e.dump())).toEqual([]);
  });

  test("Apply master asks for the master with the page filled in; Comment on page and the Document map lenses open their panels", async () => {
    covers(
      "command:paged.page.applyMaster",
      "command:paged.comments.commentOnPage",
      "command:paged.documentMap.headings",
      "command:paged.documentMap.objects",
    );
    const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
    const page = (
      (await e.dump()).collections.pages as Array<{ selfId: string }>
    )[0]!.selfId;
    await e.invoke("paged.page.applyMaster", { pageId: page });
    expect(asked).toEqual([
      { op: "applyMasterToPage", prefill: { page: `page:${page}` } },
    ]);
    const shown = panels(e, ["paged.comments", "paged.document-map"]);
    await e.invoke("paged.comments.commentOnPage", { pageId: page });
    expect(
      requestedCommentTarget(
        e.editor.scope,
        e.state.selection.elementSelection,
        e.state.contentSelection.contentSelection,
      ),
    ).toEqual({ kind: "page", page });
    await e.invoke("paged.documentMap.headings");
    expect(documentMapLens(e.editor.scope)).toBe("structure");
    await e.invoke("paged.documentMap.objects");
    expect(documentMapLens(e.editor.scope)).toBe("layers");
    expect(shown).toEqual([
      "paged.comments",
      "paged.document-map",
      "paged.document-map",
    ]);
  });
});
