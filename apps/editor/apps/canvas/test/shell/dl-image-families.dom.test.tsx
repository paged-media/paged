/*
 * This file is part of paged (https://paged.media).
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

// Image's tool families in the standard editor (Direct Layout 10.13 and
// 10.17; editor ADR 1255, amendment of 2026-12-19): paged.image loaded
// through the editor's bundle loader, an image placed in a frame on an
// engine document and opened (its edit context), then its tools reached
// the ways a designer reaches them: the rail's card, search and keys.
// Painting and moving pixels need WebGPU, which this runtime has not: the
// state kept here is the image's selection, and the unsaved stroke of
// 10.13 is the GPU journey's (tests/journey/plugins).

import { act, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";

import { apply } from "../panels/fixtures";
import { twoColourPng } from "../panels/support/png";
import {
  mountStandardEditor,
  settle,
  until,
  type StandardEditor,
} from "./support/standard-editor";

const IMG = "media.paged.image.tool.";
const SELECTION_SLOT = `${IMG}marqueeRect`;
const PANEL = '[data-panel-host="media.paged.image.panel.adjustments"]';

// An engine, the image's wasm and the decode on this thread: slower than
// the lane's default per test.
let mounted: StandardEditor | null = null;
const realWorker = globalThis.Worker;
afterEach(() => {
  mounted?.dispose();
  mounted = null;
  globalThis.Worker = realWorker;
});

const q = <E extends Element = HTMLElement>(selector: string) =>
  document.querySelector<E>(selector);

/** An 8 × 4 px image placed in a frame, selected and opened. */
async function openImage(directLayout = false) {
  // The decode pool's workers never answer here: decoding falls back to
  // this thread, as it does where a host has no workers.
  globalThis.Worker = class {
    constructor() {
      throw new Error("no workers in this runtime");
    }
  } as unknown as typeof Worker;
  const editor = await mountStandardEditor({
    bundles: ["media.paged.image"],
    directLayout,
  });
  mounted = editor;
  const c = editor.client;
  const [page] = (await c.collection("pages")) as Array<{ selfId: string }>;
  const pageId = page!.selfId;
  const frame = (
    await apply(c, {
      op: "insertFrame",
      args: { pageId, bounds: [100, 100, 300, 400] },
    } as Mutation)
  ).createdId as ElementId;
  await apply(c, {
    op: "placeImage",
    args: { elementId: String(frame.id), uri: "file:///image.png" },
  } as Mutation);
  await apply(c, {
    op: "replaceImageBytes",
    args: {
      elementId: String(frame.id),
      bytes: Array.from(twoColourPng(8, 4)),
    },
  } as Mutation);
  await settle();
  await act(async () => {
    const got = await c.setElementSelection([frame], "replace");
    editor.paged().selection.setElementSelection(got);
  });
  await act(async () => {
    await editor.registries.commands.invoke(
      "media.paged.image.command.adjustSelected",
    );
  });
  await until(() => editor.paged().editContext?.type === "rasterImage", 400);
  await until(() => (q(PANEL)?.textContent ?? "").includes("8×4"), 400);
  await settle();
  return { editor, frame, pageId };
}

/** A key pressed on the canvas (inside the editor). */
async function press(init: KeyboardEventInit): Promise<void> {
  const on = q("[data-test-canvas]") ?? document.body;
  await act(async () => {
    on.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  await settle();
}

const toolOf = (e: StandardEditor) => e.paged().tool.toolState.base;
const contextOf = (e: StandardEditor) => e.paged().editContext?.type ?? null;
const affects = () => q("[data-fs-affects]")?.getAttribute("data-fs-affects");
const geometry = async (e: StandardEditor, frame: ElementId) =>
  JSON.stringify(await e.client.elementGeometry([frame]));
const readout = (id: string) =>
  q(`[data-bar-readout="${id}"]`)?.textContent ?? null;

describe("DL-10.17 — Image · Repair: J is the Healing brush inside the image, the fill target outside", () => {
  test("DL-10.17 — J with the image open arms the Healing brush; out in the layout J changes only the fill target; with a caret in text J arms nothing and changes nothing", async () => {
    const { editor, frame, pageId } = await openImage();
    expect(contextOf(editor)).toBe("rasterImage");
    const fill = affects();

    // Inside the image: J is the Healing brush.
    await press({ key: "j", code: "KeyJ" });
    expect(toolOf(editor)).toBe(`${IMG}heal`);
    expect(contextOf(editor)).toBe("rasterImage");
    expect(affects()).toBe(fill);

    // Out to the layout: Escape until the image is closed.
    for (let i = 0; i < 3 && contextOf(editor) !== null; i++)
      await press({ key: "Escape", code: "Escape" });
    expect(contextOf(editor)).toBeNull();
    const tool = toolOf(editor);
    expect(tool).not.toBe(`${IMG}heal`);
    const frameBefore = await geometry(editor, frame);
    const history = (await editor.client.undoLog(0)).undoLen;

    // In the layout: J changes the fill target, and nothing else.
    await press({ key: "j", code: "KeyJ" });
    expect(affects()).not.toBe(fill);
    expect(affects()).toBeTruthy();
    expect(toolOf(editor)).toBe(tool);
    expect(contextOf(editor)).toBeNull();
    expect(await geometry(editor, frame)).toBe(frameBefore);
    expect((await editor.client.undoLog(0)).undoLen).toBe(history);

    // Typing into text: a caret in a story, J arms no tool and the fill
    // target stays where it is.
    await apply(editor.client, {
      op: "insertTextFrame",
      args: { pageId, bounds: [420, 100, 480, 400] },
    } as Mutation);
    const stories = (await editor.client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const storyId = stories.at(-1)!.selfId;
    await act(async () => {
      editor.paged().tool.setBaseTool("paged.tool.type");
      editor.paged().contentSelection.setContentSelection({
        storyId,
        start: 0,
        end: 0,
        affinity: false,
      });
    });
    await settle();
    const typed = affects();
    for (const letter of ["j", "J"]) {
      await press({ key: letter, code: "KeyJ", shiftKey: letter === "J" });
      expect(toolOf(editor)).toBe("paged.tool.type");
      expect(affects()).toBe(typed);
      expect(contextOf(editor)).toBeNull();
    }
  }, 120_000);
});

describe("Image · Selections: every selection tool from the card and from search keeps the image, its layer and its selection (Direct Layout 10.13; the unsaved stroke is the GPU journey's)", () => {
  test("Polygonal lasso, Magnetic lasso, Quick selection, Refine edge brush and Object selection, each picked from the Selections card and then from search, keep the image open on its layer with its selection; Combine reads Replace, Add, Subtract and Intersect, and Object selection with no model says how to enable one and arms Quick selection instead", async () => {
    const { editor, frame } = await openImage(true);
    const frameBefore = await geometry(editor, frame);
    const history = (await editor.client.undoLog(0)).undoLen;

    // The image's state to keep: all of it selected.
    await act(async () => {
      await editor.registries.commands.invoke(
        "media.paged.image.command.selectAll",
      );
    });
    await act(async () => {
      await editor.registries.commands.invoke(`paged.tool.activate.${IMG}move`);
    });
    await settle();
    await until(() => (readout("image.pixels.bounds") ?? "").includes("8 × 4"));
    const selected = readout("image.pixels.bounds");
    const layer = readout("image.pixels.layer");
    expect(layer).toBeTruthy();
    expect(readout("image.pixels.output")).toBe("8 × 4 px");

    /** The image open, on its layer, with its selection. */
    async function kept(tool: string) {
      expect(toolOf(editor)).toBe(tool);
      expect(contextOf(editor)).toBe("rasterImage");
      await act(async () => {
        await editor.registries.commands.invoke(
          `paged.tool.activate.${IMG}move`,
        );
      });
      await settle();
      expect(contextOf(editor)).toBe("rasterImage");
      expect(readout("image.pixels.bounds")).toBe(selected);
      expect(readout("image.pixels.layer")).toBe(layer);
      expect(await geometry(editor, frame)).toBe(frameBefore);
      expect((await editor.client.undoLog(0)).undoLen).toBe(history);
    }
    const picks: Array<[id: string, name: string]> = [
      ["polygonal-lasso", "Polygonal lasso"],
      ["magneticLasso", "Magnetic lasso"],
      ["quickSelect", "Quick selection"],
      ["refineEdge", "Refine edge brush"],
      ["objectSelection", "Object selection"],
    ];
    // From the card: the Selections slot's flyout, the tool's row.
    for (const [id] of picks) {
      const slot = q(`[data-tool-rail] [data-tool-slot="${SELECTION_SLOT}"]`);
      expect(slot).not.toBeNull();
      slot!.focus();
      await act(async () =>
        fireEvent.keyDown(slot!, { key: "F10", shiftKey: true }),
      );
      await settle();
      const card = q(`[data-tool-flyout="${SELECTION_SLOT}"]`)!;
      expect(card.getAttribute("data-tool-family")).toBe("Image · Selections");
      const row = card.querySelector<HTMLElement>(`[data-tool="${IMG}${id}"]`)!;
      expect(row).not.toBeNull();
      await act(async () => fireEvent.click(row));
      await settle();
      await kept(`${IMG}${id}`);
    }
    // From search: the tool by its name.
    for (const [id, name] of picks) {
      const rows = await editor.search(name);
      const row = rows.find(
        (r) =>
          r.getAttribute("data-value") === `paged.tool.activate.${IMG}${id}`,
      );
      expect(row).toBeDefined();
      await act(async () => fireEvent.click(row!));
      await settle();
      await kept(`${IMG}${id}`);
    }

    // Combine sits on the selection tools' bar, all four choices.
    await act(async () => {
      await editor.registries.commands.invoke(
        `paged.tool.activate.${IMG}polygonal-lasso`,
      );
    });
    await settle();
    const combine = q('[data-bar-segments="image.combine"]')!;
    expect(
      [...combine.querySelectorAll("[data-bar-segment]")].map((s) =>
        s.getAttribute("data-bar-segment"),
      ),
    ).toEqual(["replace", "add", "subtract", "intersect"]);

    // Object selection with no local model: how to enable one, and a
    // manual tool beside it that keeps the image.
    await act(async () => {
      await editor.registries.commands.invoke(
        `paged.tool.activate.${IMG}objectSelection`,
      );
    });
    await settle();
    expect(readout("image.objectModel")).toBe(
      "Object selection needs a local image model. Install one in Settings ▸ Models; until then, select by hand with Quick selection or the Lasso.",
    );
    const manual = q<HTMLButtonElement>(
      `[data-command="paged.tool.activate.${IMG}quickSelect"]`,
    )!;
    expect(manual).not.toBeNull();
    await act(async () => fireEvent.click(manual));
    await settle();
    await kept(`${IMG}quickSelect`);
  }, 120_000);
});

describe("DL-10.20 — Image · Shapes and type: the shape tools stay in the image and say what they draw into", () => {
  test("DL-10.20 — Ellipse, Polygon, Line and Custom shape from the Shapes card in turn keep the image open on its layer; Shape, Path or Pixels is chosen on the bar before the drag, and the bar names the layer and, for pixels, the size", async () => {
    const { editor, frame } = await openImage(true);
    const frameBefore = await geometry(editor, frame);
    const history = (await editor.client.undoLog(0)).undoLen;
    const slotId = `${IMG}rectangleShape`;
    const mode = () =>
      [...document.querySelectorAll<HTMLSelectElement>("select")].find((s) =>
        ["shape", "path", "pixels"].every((v) =>
          [...s.options].some((o) => o.value === v),
        ),
      )!;
    let layer: string | null = null;
    for (const id of [
      "ellipseShape",
      "polygonShape",
      "lineShape",
      "customShape",
    ]) {
      const slot = q(`[data-tool-rail] [data-tool-slot="${slotId}"]`)!;
      slot.focus();
      await act(async () =>
        fireEvent.keyDown(slot, { key: "F10", shiftKey: true }),
      );
      await settle();
      const card = q(`[data-tool-flyout="${slotId}"]`)!;
      expect(card.getAttribute("data-tool-family")).toBe(
        "Image · Shapes and type",
      );
      await act(async () =>
        fireEvent.click(
          card.querySelector<HTMLElement>(`[data-tool="${IMG}${id}"]`)!,
        ),
      );
      await settle();
      expect(toolOf(editor)).toBe(`${IMG}${id}`);
      expect(contextOf(editor)).toBe("rasterImage");
      const choose = async (value: string) => {
        await act(async () => fireEvent.change(mode(), { target: { value } }));
        await settle();
      };
      await choose("pixels");
      layer ??= readout("image.landing.layer");
      expect(layer).toBeTruthy();
      expect(readout("image.landing.layer")).toBe(layer);
      expect(readout("image.landing.output")).toBe("8 × 4 px");
      await choose("shape");
      expect(readout("image.landing.layer")).toBe(`New layer above ${layer}`);
      expect(readout("image.landing.output")).toBe("Vector");
      expect(readout("image.path.destination")).toBe("Shape layer");
    }
    // The image's text tool is its own, on its own key.
    await press({ key: "Z", code: "KeyZ", shiftKey: true });
    expect(toolOf(editor)).toBe(`${IMG}type`);
    expect(contextOf(editor)).toBe("rasterImage");
    expect(await geometry(editor, frame)).toBe(frameBefore);
    expect((await editor.client.undoLog(0)).undoLen).toBe(history);
  }, 120_000);
});
