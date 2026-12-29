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

// The keys a writer reaches for inside a text frame, driven through the
// real window keyboard handler (`useTextEditing`) and the real viewport
// pointer path, with every assertion read back from the engine.
//
// Each test here pins a defect that recording the product films on
// 2026-10-12 caught:
//
//   ED-1  Escape did not end text editing: the next key typed into the text.
//   ED-2  No text paste: Cmd+V with a caret did nothing (nor copy / cut).
//   ED-3  After a Type-tool drag, pointer moves with no button panned the view.
//   ED-14 No Select All: Cmd+A selected nothing, the Edit menu had no item.
//   ED-18 The first key after End was lost: "for" + End + " A" → "forA".

import { expect, test, type Page } from "@playwright/test";

import { docks, panels } from "../drivers";
import { Designer } from "../journey/driver/designer";
import { screenPoint } from "./harness/viewport";

interface Sel {
  storyId: string;
  start: number;
  end: number;
}

type CanvasGlobal = {
  __canvas: {
    contentSelection: Sel | null;
    elementSelection: Array<{ kind: string; id: string }>;
    activeTool: string;
    client: {
      send: (m: unknown) => Promise<{
        kind: string;
        payload: {
          content?: {
            paragraphs: Array<{ runs: Array<{ text: string }> }>;
          } | null;
        };
      }>;
      caretGeometry: (s: Sel) => Promise<{
        xPt: number;
        topPt: number;
        heightPt: number;
      } | null>;
      camera: { read: () => { scale: number; tx: number; ty: number } };
      setElementSelection: (ids: unknown[], mode: string) => Promise<unknown[]>;
      undo: () => Promise<unknown>;
    };
    registries: {
      commands: { invoke: (id: string) => Promise<unknown> };
      menus: { list: () => Array<{ path: string; command: string }> };
    };
  };
};

/** The story's text, paragraphs joined with "\n" (the engine's own
 *  inter-paragraph boundary), read from the engine — not the mirror. */
async function storyText(page: Page, storyId: string): Promise<string | null> {
  return page.evaluate(async (sid) => {
    const c = (globalThis as unknown as CanvasGlobal).__canvas.client;
    const r = await c.send({
      kind: "requestStoryContent",
      payload: { storyId: sid },
    });
    const content = r.payload.content;
    if (!content) return null;
    return content.paragraphs
      .map((p) => p.runs.map((run) => run.text).join(""))
      .join("\n");
  }, storyId);
}

const contentSelection = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as CanvasGlobal).__canvas.contentSelection,
  );

const elementSelection = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as CanvasGlobal).__canvas.elementSelection,
  );

const camera = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as CanvasGlobal).__canvas.client.camera.read(),
  );

/** A blank document holding one text frame with `text` in its story. */
async function docWithText(
  page: Page,
  text: string,
): Promise<{ d: Designer; frameId: string; storyId: string }> {
  const d = new Designer(page);
  await d.open();
  await d.newDocument();
  const { frameId, storyId } = await d.addTextFrame({
    x0: 72,
    y0: 72,
    x1: 360,
    y1: 220,
  });
  expect(storyId, "the new frame's story").toBeTruthy();
  await page.evaluate(
    async ({ sid, t }) => {
      const c = (
        globalThis as unknown as {
          __canvas: { client: { mutate: (m: unknown) => Promise<unknown> } };
        }
      ).__canvas.client;
      await c.mutate({
        op: "insertText",
        args: { storyId: sid, offset: 0, text: t },
      });
    },
    { sid: storyId!, t: text },
  );
  await expect.poll(() => storyText(page, storyId!)).toBe(text);
  return { d, frameId, storyId: storyId! };
}

/** Click into the story with the Type tool at `offset` — the real
 *  pointer path that places a caret — and wait for the caret. */
async function clickCaret(
  page: Page,
  d: Designer,
  storyId: string,
  offset: number,
): Promise<void> {
  await d.activate("type");
  const geo = await page.evaluate(
    async ({ sid, off }) =>
      (globalThis as unknown as CanvasGlobal).__canvas.client.caretGeometry({
        storyId: sid,
        start: off,
        end: off,
      }),
    { sid: storyId, off: offset },
  );
  expect(geo, "caret geometry").toBeTruthy();
  const pt = await screenPoint(
    page,
    geo!.xPt + 0.5,
    geo!.topPt + geo!.heightPt / 2,
  );
  await page.mouse.click(pt.x, pt.y);
  await expect
    .poll(async () => (await contentSelection(page))?.storyId ?? null)
    .toBe(storyId);
  // Keystrokes must reach the window handler, not a focused panel input.
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el && el !== document.body) el.blur?.();
  });
}

test.describe("text editing keys (film defects)", () => {
  test("ED-18 — keys typed right after End land after the line end (the first space survives) @feat:editor-tools.text.caret-typing @feat:stories-text.caret-selection @level:edge", async ({
    page,
  }) => {
    const { d, storyId } = await docWithText(page, "for");
    await clickCaret(page, d, storyId, 0);

    // End round-trips to the engine for the line's extent; the next keys
    // arrive while that answer is still in flight. They must wait for it
    // rather than land at the old caret and then have the late answer
    // drag the caret back over them.
    await page.keyboard.press("End");
    await page.keyboard.type(" A");

    await expect.poll(() => storyText(page, storyId)).toBe("for A");
    const sel = await contentSelection(page);
    expect(sel?.start).toBe(5);
    expect(sel?.end).toBe(5);
  });

  test("ED-1 — Escape ends text editing: the frame is selected, the Selection tool is active, and V types nothing @feat:editor-tools.text.caret-typing @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const { d, frameId, storyId } = await docWithText(page, "Headline");
    await clickCaret(page, d, storyId, 4);

    await page.keyboard.press("Escape");

    // Out of the text: no caret, the frame that held it selected, and the
    // Selection tool in hand (InDesign's Escape from the Type tool).
    await expect.poll(() => contentSelection(page)).toBeNull();
    await expect
      .poll(async () => (await elementSelection(page)).map((e) => e.id))
      .toEqual([frameId]);
    await expect(
      page.locator('[data-tool-slot="select"][data-active="true"]'),
    ).toBeVisible();

    // The key that used to be typed into the headline.
    await page.keyboard.press("v");
    await page.waitForTimeout(300);
    expect(await storyText(page, storyId)).toBe("Headline");
  });

  test("ED-2 — Cmd+V pastes plain text at the caret as one undoable insert; Cmd+C / Cmd+X copy and cut the range @feat:stories-text.text.insert @feat:stories-text.text.delete @feat:editor-tools.text.caret-typing @level:happy", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { d, storyId } = await docWithText(page, "Hello world");
    await clickCaret(page, d, storyId, 5);
    await page.keyboard.press("End");
    await expect
      .poll(async () => (await contentSelection(page))?.start)
      .toBe(11);

    // Two lines in, two paragraphs out; CRLF from another app is one break.
    await page.evaluate(() =>
      navigator.clipboard.writeText(", again\r\nSecond paragraph"),
    );
    await page.keyboard.press("ControlOrMeta+V");
    await expect
      .poll(() => storyText(page, storyId))
      .toBe("Hello world, again\nSecond paragraph");
    // The caret follows the pasted text.
    const after = await contentSelection(page);
    expect(after?.start).toBe(after?.end);
    expect(after?.start).toBe("Hello world, again\nSecond paragraph".length);

    // One undo step takes the whole paste back.
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => storyText(page, storyId)).toBe("Hello world");

    // Copy a range, then cut it.
    await page.evaluate(
      ({ sid }) => {
        const c = (
          globalThis as unknown as {
            __canvas: { setContentSelection: (s: unknown) => void };
          }
        ).__canvas;
        c.setContentSelection({ storyId: sid, start: 0, end: 5 });
      },
      { sid: storyId },
    );
    await expect.poll(async () => (await contentSelection(page))?.end).toBe(5);
    await page.keyboard.press("ControlOrMeta+C");
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("Hello");
    expect(await storyText(page, storyId)).toBe("Hello world");

    await page.evaluate(() => navigator.clipboard.writeText(""));
    await page.keyboard.press("ControlOrMeta+X");
    await expect.poll(() => storyText(page, storyId)).toBe(" world");
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("Hello");
    const cut = await contentSelection(page);
    expect(cut?.start).toBe(0);
    expect(cut?.end).toBe(0);
  });

  test("ED-3 — a Type-tool drag pulls out a frame with the caret in it, and later pointer moves do not pan @feat:editor-tools.text.caret-typing @feat:editor-tools.gesture-lifecycle @feat:editor-tools.nav.pan @level:gesture", async ({
    page,
  }) => {
    const d = new Designer(page);
    await d.open();
    await d.newDocument();
    await d.activate("type");

    const a = await screenPoint(page, 72, 72);
    const b = await screenPoint(page, 300, 200);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();

    // The new frame holds the caret, so typing goes straight into it.
    await expect
      .poll(async () => (await contentSelection(page))?.storyId ?? null)
      .not.toBeNull();
    const sel = (await contentSelection(page))!;
    expect(sel.start).toBe(0);

    // Moving the pointer with no button held is a hover, never a pan.
    const before = await camera(page);
    await page.mouse.move(b.x + 120, b.y + 90, { steps: 6 });
    await page.mouse.move(b.x - 60, b.y + 30, { steps: 6 });
    await page.waitForTimeout(200);
    expect(await camera(page)).toEqual(before);

    await page.keyboard.type("Typed");
    await expect.poll(() => storyText(page, sel.storyId)).toBe("Typed");
  });

  test("ED-14 — Cmd+A in text selects the whole story @feat:stories-text.caret-selection @feat:editor-shell.keyboard-shortcuts @level:happy", async ({
    page,
  }) => {
    const text = "First paragraph\nSecond one";
    const { d, storyId } = await docWithText(page, text);
    await clickCaret(page, d, storyId, 3);

    await page.keyboard.press("ControlOrMeta+A");
    await expect
      .poll(async () => {
        const s = await contentSelection(page);
        return s ? `${s.storyId}:${s.start}:${s.end}` : null;
      })
      .toBe(`${storyId}:0:${text.length}`);

    // And the range behaves like any range: typing replaces all of it.
    await page.keyboard.type("X");
    await expect.poll(() => storyText(page, storyId)).toBe("X");
  });
});

/** The live selection set through the editor's own door. */
const select = (page: Page, sel: Sel & { cell?: unknown }) =>
  page.evaluate((s) => {
    (
      globalThis as unknown as {
        __canvas: { setContentSelection: (s: unknown) => void };
      }
    ).__canvas.setContentSelection(s);
  }, sel);

test.describe("text editing as in InDesign (editor ADR 1262)", () => {
  test("ü and an emoji are one Backspace each, a word one undo, and typing goes on after it @feat:stories-text.text.delete @feat:editor-tools.text.caret-typing @level:edge", async ({
    page,
  }) => {
    const { d, storyId } = await docWithText(page, "a");
    await clickCaret(page, d, storyId, 1);
    await page.keyboard.press("End");
    await page.keyboard.type(" für 😀");
    await expect.poll(() => storyText(page, storyId)).toBe("a für 😀");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect.poll(() => storyText(page, storyId)).toBe("a f");
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => storyText(page, storyId)).toBe("a für 😀");
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => storyText(page, storyId)).toBe("a für ");
    await page.keyboard.type("dich");
    await expect.poll(() => storyText(page, storyId)).toBe("a für dich");
    // Past the end there is nothing: the next letter still lands.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("!");
    await expect.poll(() => storyText(page, storyId)).toBe("a für dich!");
  });

  test("the Edit menu copies and pastes text, and the text keeps its bold @feat:stories-text.text.insert @feat:editor-shell.menus @level:happy", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { d, storyId } = await docWithText(page, "bold plain");
    await clickCaret(page, d, storyId, 2);
    const run = (id: string) =>
      page.evaluate(
        (command) =>
          (
            globalThis as unknown as CanvasGlobal
          ).__canvas.registries.commands.invoke(command),
        id,
      );
    await select(page, { storyId, start: 0, end: 4 });
    await run("paged.text.bold");
    await run("paged.edit.copy");
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("bold");
    await select(page, { storyId, start: 10, end: 10 });
    await run("paged.edit.paste");
    await expect.poll(() => storyText(page, storyId)).toBe("bold plainbold");
    const styles = await page.evaluate(async (sid) => {
      const c = (globalThis as unknown as CanvasGlobal).__canvas.client;
      const r = await c.send({
        kind: "requestStoryContent",
        payload: { storyId: sid },
      });
      const runs = r.payload.content!.paragraphs[0]!.runs as Array<{
        text: string;
        fontStyle?: string | null;
      }>;
      return runs.map((x) => [x.text, x.fontStyle === "Bold"]);
    }, storyId);
    expect(styles).toEqual([
      ["bold", true],
      [" plain", false],
      ["bold", true],
    ]);
  });

  test("Cmd+Z works with a dropdown focused @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const { d, storyId } = await docWithText(page, "one");
    await clickCaret(page, d, storyId, 3);
    await page.keyboard.press("End");
    await page.keyboard.type("two");
    await expect.poll(() => storyText(page, storyId)).toBe("onetwo");
    await page.locator('[role="toolbar"] select').first().focus();
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => storyText(page, storyId)).toBe("one");
  });

  test("the view follows the caret out of the window, and stays put after a scroll @feat:editor-tools.nav.pan @feat:stories-text.caret-selection @level:edge", async ({
    page,
  }) => {
    const { d, storyId } = await docWithText(page, "x");
    await clickCaret(page, d, storyId, 1);
    // The frame scrolled out at the top, the caret with it.
    const box = await page
      .locator('[data-canvas-surface="viewport"]')
      .boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(300);
    const caretY = async () => {
      const at = await page.evaluate(async () => {
        const c = (globalThis as unknown as CanvasGlobal).__canvas;
        return c.client.caretGeometry(c.contentSelection!);
      });
      return (await screenPoint(page, at!.xPt, at!.topPt)).y - box!.y;
    };
    expect(await caretY()).toBeLessThan(0);
    await page.keyboard.type("y");
    await expect.poll(caretY).toBeGreaterThan(0);
    expect(await caretY()).toBeLessThan(box!.height);
  });

  test("a drag in a table cell selects the cell's text, and Tab goes to the next cell @feat:stories-text.caret-selection @level:gesture", async ({
    page,
  }) => {
    const { d, storyId } = await docWithText(page, "body");
    const tableId = await page.evaluate(async (sid) => {
      const { client } = (
        globalThis as unknown as {
          __canvas: {
            client: {
              mutate: (m: unknown) => Promise<{
                payload: { createdId: { id: { table_id: string } } };
              }>;
            };
          };
        }
      ).__canvas;
      const made = await client.mutate({
        op: "insertTable",
        args: {
          storyId: sid,
          rows: 1,
          cols: 2,
          columnWidths: [120, 120],
        },
      });
      const id = made.payload.createdId.id.table_id;
      await client.mutate({
        op: "insertText",
        args: {
          storyId: sid,
          offset: 0,
          text: "Zelle",
          cell: { tableId: id, row: 0, col: 0 },
        },
      });
      return id;
    }, storyId);
    const cell = { tableId, row: 0, col: 0 };
    const at = async (offset: number) => {
      const geo = await page.evaluate(
        (s) =>
          (globalThis as unknown as CanvasGlobal).__canvas.client.caretGeometry(
            s as unknown as Sel,
          ),
        { storyId, start: offset, end: offset, cell },
      );
      return screenPoint(page, geo!.xPt + 0.5, geo!.topPt + geo!.heightPt / 2);
    };
    await d.activate("type");
    const from = await at(1);
    const to = await at(4);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(() => contentSelection(page))
      .toMatchObject({ storyId, start: 1, end: 4, cell });
    await page.keyboard.press("Tab");
    await expect
      .poll(() => contentSelection(page))
      .toMatchObject({ start: 0, end: 0, cell: { tableId, row: 0, col: 1 } });
  });
});

test.describe("Select All (film defect ED-14)", () => {
  test("ED-14 — Edit ▸ Select All and Cmd+A select every page item on the spread @feat:editor-tools.select.click-marquee @feat:editor-shell.menus @feat:editor-shell.keyboard-shortcuts @level:happy", async ({
    page,
  }) => {
    const d = new Designer(page);
    await d.open();
    await d.newDocument();
    const { frameId } = await d.addTextFrame({
      x0: 72,
      y0: 72,
      x1: 300,
      y1: 200,
    });
    const rectId = await page.evaluate(async () => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            handle: { pageIds: string[] };
            client: {
              mutate: (m: unknown) => Promise<{
                payload?: { createdId?: { id?: string } | null };
              }>;
            };
          };
        }
      ).__canvas;
      const r = await c.client.mutate({
        op: "insertFrame",
        args: { pageId: c.handle.pageIds[0], bounds: [300, 100, 400, 250] },
      });
      return r.payload?.createdId?.id ?? null;
    });
    expect(rectId).toBeTruthy();

    const menuPaths = await page.evaluate(() =>
      (globalThis as unknown as CanvasGlobal).__canvas.registries.menus
        .list()
        .map((m) => m.path),
    );
    expect(menuPaths).toContain("Edit/Select all");

    await d.activate("select");
    await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (el && el !== document.body) el.blur?.();
    });
    await page.keyboard.press("ControlOrMeta+A");
    await expect
      .poll(async () => (await elementSelection(page)).map((e) => e.id).sort())
      .toEqual([frameId, rectId as string].sort());

    // The menu item runs the same command.
    await page.evaluate(async () => {
      const c = (globalThis as unknown as CanvasGlobal).__canvas;
      await c.client.setElementSelection([], "replace");
    });
    await page.evaluate(async () => {
      await (
        globalThis as unknown as CanvasGlobal
      ).__canvas.registries.commands.invoke("paged.edit.selectAll");
    });
    await expect
      .poll(async () => (await elementSelection(page)).map((e) => e.id).sort())
      .toEqual([frameId, rectId as string].sort());
  });

  test("ED-14 — Cmd+A in a text field selects the field's text, not the page items @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const d = new Designer(page);
    await d.open();
    await d.newDocument();
    await d.addTextFrame({ x0: 72, y0: 72, x1: 300, y1: 200 });
    await page.evaluate(async () => {
      await (
        globalThis as unknown as CanvasGlobal
      ).__canvas.client.setElementSelection([], "replace");
    });

    // A text field of the left dock: the Layers panel's filter, which its
    // menu shows.
    await panels.choose(page, "paged.layers", "[data-layers-filter-toggle]");
    const field = docks
      .onSide(page, "left")
      .locator("input[data-layers-filter]");
    await field.click();
    await field.pressSequentially("cover");
    await page.keyboard.press("ControlOrMeta+A");
    expect(
      await field.evaluate((el) => {
        const i = el as HTMLInputElement;
        return [i.selectionStart, i.selectionEnd];
      }),
      "the field's text is selected",
    ).toEqual([0, 5]);
    expect(await elementSelection(page), "no page item was selected").toEqual(
      [],
    );
    await page.keyboard.type("x");
    await expect(field).toHaveValue("x");
  });
});
