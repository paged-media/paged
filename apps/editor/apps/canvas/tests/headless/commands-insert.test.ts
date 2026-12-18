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
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// `paged.insert.*` against the real engine: each insert lands the element
// it promises on the page in view, selected, painted with the graphic
// default where it is a shape, and one undo step takes it away again.
// Pages: Add page and Delete page change the page list and undo in one
// step; the last page is refused. With no document or inside an edit
// context nothing reaches the engine.

import { afterEach, describe, expect, test } from "bun:test";

import {
  covers,
  gestureFixture,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import {
  dumpDiff,
  elementKey,
  type ModelDump,
} from "@paged-media/test-kit/headless";

import { createHeadlessEditor, type HeadlessEditor } from "./harness";

let ed: HeadlessEditor | null = null;
afterEach(async () => {
  await ed?.dispose();
  ed = null;
});

const blank = async () =>
  (ed = await createHeadlessEditor({ blank: [612, 792] }));

async function run(e: HeadlessEditor, command: string, payload?: unknown) {
  const before = await e.dump();
  const outcome = await e.invoke(command, payload);
  await e.idle();
  return { before, after: await e.dump(), outcome };
}

async function expectOneUndoStep(e: HeadlessEditor, before: ModelDump) {
  await e.invoke("paged.editor.undo");
  await e.idle();
  expect(dumpDiff(before, await e.dump())).toEqual([]);
}

const created = (before: ModelDump, after: ModelDump) =>
  Object.keys(after.elements).filter((k) => !(k in before.elements));

type Entry = { path: string; value: { value: unknown } };
const prop = (dump: ModelDump, key: string, path: string) =>
  ((dump.elements[key] as { entries: Entry[] }).entries.find(
    (e) => e.path === path,
  )?.value.value ?? null) as unknown;

describe("the shape inserts", () => {
  const cases = [
    ["paged.insert.textFrame", "textFrame", [336, 186, 456, 426], null],
    [
      "paged.insert.rectangle",
      "rectangle",
      [316, 226, 476, 386],
      "Color/Black",
    ],
    ["paged.insert.ellipse", "oval", [316, 226, 476, 386], "Color/Black"],
  ] as const;

  test("text frame, rectangle, ellipse: one new element centred on the page, selected, one undo step", async () => {
    covers(
      "command:paged.insert.textFrame",
      "command:paged.insert.rectangle",
      "command:paged.insert.ellipse",
    );
    const e = await blank();
    for (const [command, kind, box, stroke] of cases) {
      const { before, after, outcome } = await run(e, command);
      const fresh = created(before, after).filter((k) =>
        k.startsWith(`${kind}:`),
      );
      expect({ command, n: fresh.length }).toEqual({ command, n: 1 });
      const [geometry] = await e.client.elementGeometry([
        e.state.selection.elementSelection[0],
      ]);
      expect({ command, bounds: geometry?.bounds }).toEqual({
        command,
        bounds: [...box],
      });
      if (stroke)
        expect(prop(after, fresh[0], "frameStrokeColor")).toBe(stroke);
      expect((outcome as { applied: boolean }).applied).toBe(true);
      expect(e.state.selection.elementSelection.map(elementKey)).toEqual(fresh);
      expect(e.problems()).toEqual([]);
      await expectOneUndoStep(e, before);
    }
  });

  test("line: a horizontal graphic line through the page centre, one undo step", async () => {
    covers("command:paged.insert.line");
    const e = await blank();
    const { before, after } = await run(e, "paged.insert.line");
    const fresh = created(before, after);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatch(/^graphicLine:/);
    expect(prop(after, fresh[0], "frameStrokeColor")).toBe("Color/Black");
    await expectOneUndoStep(e, before);
  });

  test("table without a caret: a text frame holding a 4 × 3 table, one undo step (SH-202)", async () => {
    covers("command:paged.insert.table");
    const e = await blank();
    const { before, after, outcome } = await run(e, "paged.insert.table");
    expect((outcome as { applied: boolean }).applied).toBe(true);
    expect(created(before, after).some((k) => k.startsWith("textFrame:"))).toBe(
      true,
    );
    const table = (
      outcome as { createdId: { kind: string; id: { table_id: string } } }
    ).createdId;
    expect(table.kind).toBe("table");
    // The caret is in A1 of the new table, ready to type.
    expect(e.state.contentSelection.contentSelection).toMatchObject({
      start: 0,
      end: 0,
      cell: { tableId: table.id.table_id, row: 0, col: 0 },
    });
    await expectOneUndoStep(e, before);
  });
});

describe("pages", () => {
  test("Add page adds one page after the page in view; one undo step removes it", async () => {
    covers("command:paged.insert.newPage");
    const e = await blank();
    const { before, after } = await run(e, "paged.insert.newPage");
    expect((after.collections.pages as unknown[]).length).toBe(2);
    await expectOneUndoStep(e, before);
  });

  test("Append page adds a page after the last one, a count of 2 adds two; each one undo step", async () => {
    covers("command:paged.insert.appendPage");
    const e = await blank();
    const one = await run(e, "paged.insert.appendPage");
    expect((one.after.collections.pages as unknown[]).length).toBe(2);
    await expectOneUndoStep(e, one.before);
    const two = await run(e, "paged.insert.appendPage", { count: 2 });
    expect((two.after.collections.pages as unknown[]).length).toBe(3);
    await expectOneUndoStep(e, two.before);
  });

  test("Delete page removes the page in view; one undo step restores it with its items", async () => {
    covers("command:paged.insert.deletePage");
    ed = await createHeadlessEditor({ idml: gestureFixture("targets") });
    // The view on page 2 (pages stack with a 24 pt gap).
    ed.state.camera.setCamera({ scale: 1, tx: 0, ty: -(792 + 24) });
    const { before, after } = await run(ed, "paged.insert.deletePage");
    expect(
      (after.collections.pages as Array<{ selfId: string }>).map(
        (p) => p.selfId,
      ),
    ).toEqual([T.pageId]);
    expect(after.elements[elementKey(T.secondFrame.id)] ?? null).toBeNull();
    await expectOneUndoStep(ed, before);
  });

  test("Facing pages lays the pages out as spreads, page 1 alone; one undo step puts them back (engine ADR 1312)", async () => {
    covers("command:paged.insert.facingPages");
    const e = await blank();
    await run(e, "paged.insert.newPage");
    await run(e, "paged.insert.newPage");
    const { before, after } = await run(e, "paged.insert.facingPages");
    const spreads = (d: typeof after) =>
      (d.collections.pages as Array<{ spreadId: string | null }>).map(
        (p) => p.spreadId,
      );
    const [first, second, third] = spreads(after);
    expect(first).not.toBe(second);
    expect(second).toBe(third);
    expect(new Set(spreads(before)).size).toBe(3);
    await expectOneUndoStep(e, before);
  });

  test("in a facing document a page moved or duplicated re-pairs the pages, each one undo step (engine ADR 1312, amendment 2026-11-14)", async () => {
    covers("command:paged.core.movePage");
    const e = await blank();
    await run(e, "paged.insert.newPage");
    await run(e, "paged.insert.newPage");
    await run(e, "paged.insert.facingPages");
    type Row = { selfId: string; spreadId: string | null };
    const rows = (d: ModelDump) => d.collections.pages as Row[];
    const ids = (d: ModelDump) => rows(d).map((p) => p.selfId);
    // Page 1 alone, then a pair: the spread index of each page.
    const pairs = (d: ModelDump) => {
      const seen: (string | null)[] = [];
      return rows(d).map((p) => {
        if (!seen.includes(p.spreadId)) seen.push(p.spreadId);
        return seen.indexOf(p.spreadId);
      });
    };
    const core = async (op: string, args: Record<string, unknown>) => {
      (
        e.objects as { core?: { invalidate(): void } | null }
      ).core?.invalidate();
      await e.invokeCore(op, args);
      await e.idle();
    };

    // Page 3, the right-hand page of the pair, to the front.
    const before = await e.dump();
    const [p1, p2, p3] = ids(before);
    await core("movePage", { page: `page:${p3}`, after: null });
    const moved = await e.dump();
    expect(ids(moved)).toEqual([p3, p1, p2]);
    expect(pairs(moved)).toEqual([0, 1, 1]);
    await expectOneUndoStep(e, before);

    // Page 2, the left-hand page of the pair: its copy faces it and
    // page 3 opens the next spread.
    await core("duplicatePage", { page: `page:${p2}` });
    const copied = await e.dump();
    const order = ids(copied);
    expect(order).toHaveLength(4);
    expect([order[0], order[1], order[3]]).toEqual([p1, p2, p3]);
    expect([p1, p2, p3]).not.toContain(order[2]);
    expect(pairs(copied)).toEqual([0, 1, 1, 2]);
    await expectOneUndoStep(e, before);
  });

  // Direct Layout 18.18: in a one-page document Delete page does not
  // apply, and says why; nothing reaches the engine.
  test("the only page: Delete page does not apply, and says why", async () => {
    covers("command:paged.insert.deletePage");
    const e = await blank();
    const { before, after, outcome } = await run(e, "paged.insert.deletePage");
    expect(outcome).toBeUndefined();
    expect(dumpDiff(before, after)).toEqual([]);
    const command = e.registries.commands.get("paged.insert.deletePage")!;
    expect(command.applicability!(e.editor)).toEqual({
      state: "disabled",
      reason: expect.stringMatching(/^this is the document's only page/),
    });
  });
});

describe("no document, inside an edit context", () => {
  const ALL = [
    "paged.insert.textFrame",
    "paged.insert.rectangle",
    "paged.insert.ellipse",
    "paged.insert.line",
    "paged.insert.table",
    "paged.insert.deletePage",
    "paged.insert.placeImage",
    "paged.insert.newPage",
  ];

  test("with no document every insert is inert", async () => {
    covers(
      "command:paged.insert.textFrame",
      "command:paged.insert.rectangle",
      "command:paged.insert.ellipse",
      "command:paged.insert.line",
      "command:paged.insert.table",
      "command:paged.insert.deletePage",
      "command:paged.insert.placeImage",
      "command:paged.insert.newPage",
    );
    ed = await createHeadlessEditor();
    const reported = ed.problems().length;
    for (const command of ALL) {
      await expect(ed.invoke(command)).resolves.toBeUndefined();
    }
    expect(ed.problems()).toHaveLength(reported);
  });

  test("inside an edit context no insert reaches the document", async () => {
    covers(
      "command:paged.insert.textFrame",
      "command:paged.insert.rectangle",
      "command:paged.insert.newPage",
      "command:paged.insert.placeImage",
    );
    const e = await blank();
    e.state.editContext = { type: "sheet" };
    const before = await e.dump();
    for (const command of ALL) {
      expect(await e.invoke(command)).toBeUndefined();
    }
    await e.idle();
    expect(dumpDiff(before, await e.dump())).toEqual([]);
  });
});
