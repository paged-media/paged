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

// Place a picture with the loaded cursor (Direct Layout 09.25), over the
// real engine: File ▸ Place's picker answered, the pointer moved and
// pressed on the canvas, and the shell's control bar reading the pending
// placement. Judged by the document, the undo history, the tool and the
// selection.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import type { ElementId, Mutation } from "@paged-media/client";
import {
  DropIntentOverlay,
  layoutPageRects,
  usePaged,
  useRegistries,
  useSelection,
  useTool,
  type PagedEditor,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import { placeImage } from "../../src/commands/insert/place-image";
import { registerHostControls } from "../../src/control-bar/contributions";
import { richScene, type RichScene } from "../panels/fixtures";
import { greyPng } from "../panels/support/png";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

type H = PanelHarness<RichScene>;

const PLACE = "paged.insert.placeImage";
const reports: string[] = [];
const seen = {
  tool: null as string | null,
  selection: [] as readonly ElementId[],
};

const realBitmap = (globalThis as { createImageBitmap?: unknown })
  .createImageBitmap;
afterEach(() => {
  unmountAll();
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap =
    realBitmap;
});

/** The bar, the canvas's viewport (where a press places), the cursor's
 *  label and File ▸ Place, as the app registers it. */
function Placing() {
  const registries = useRegistries();
  const paged = usePaged();
  useEffect(() => registerHostControls(registries), [registries]);
  useEffect(() => {
    const d = registries.commands.register({
      id: PLACE,
      title: "Place…",
      handler: () =>
        placeImage(paged as PagedEditor, (_, m) => void reports.push(m)),
    });
    return () => d.dispose();
  }, [registries, paged]);
  const { effectiveTool } = useTool();
  const { elementSelection } = useSelection();
  useEffect(() => {
    seen.tool = effectiveTool;
    seen.selection = elementSelection;
  });
  return (
    <>
      <ControlBar width={1680} />
      <div data-paged-viewport="" data-testid="viewport" />
      {/* The drop's ghost label, which the shell's services mount. */}
      <DropIntentOverlay />
    </>
  );
}

async function mount(): Promise<H> {
  localStorage.clear();
  reports.length = 0;
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap =
    async () => ({ width: 40, height: 20, close() {} });
  return (await mountPanel(Placing, {
    id: "paged.test.placing",
    scene: richScene,
  })) as H;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;
const viewport = () =>
  document.querySelector<HTMLElement>('[data-testid="viewport"]')!;

/** A graphic frame at page-local `[top, left, bottom, right]` on page 1,
 *  holding a picture when `picture`. */
async function frame(
  h: H,
  bounds: [number, number, number, number],
  picture: boolean,
): Promise<ElementId> {
  const reply = await h.mutate({
    op: "insertFrame",
    args: { pageId: h.scene.pageId, bounds },
  } as Mutation);
  const id = (reply as { payload: { createdId: ElementId } }).payload.createdId;
  if (picture)
    await h.mutate({
      op: "replaceImageBytes",
      args: { elementId: String(id.id), bytes: Array.from(greyPng(40, 20)) },
    } as Mutation);
  return id;
}

/** The client point of page 1's page-local `(x, y)` (identity camera,
 *  the viewport at the window's origin). */
function client(h: H, x: number, y: number) {
  const handle = h.paged.document.handle!;
  const [page] = layoutPageRects(handle.pageSizesPt, handle.pageOriginsPt);
  return { clientX: page!.x + x, clientY: page!.y + y };
}

async function pointer(
  h: H,
  type: "pointermove" | "pointerdown" | "pointerup",
  at: { clientX: number; clientY: number },
) {
  await act(async () => {
    viewport().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        ...at,
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : type === "pointerdown" ? 1 : 0,
      }),
    );
  });
  await h.settle();
}

/** File ▸ Place…, its picker answered with `names` (pictures). Resolves
 *  once the cursor is loaded; `done` is the command's end. */
async function load(
  h: H,
  names: string[],
): Promise<{ done: Promise<unknown> }> {
  const done = h.registries.commands.invoke(PLACE);
  await h.settle();
  const input = document.querySelector<HTMLInputElement>(
    "input[data-paged-file-chooser]",
  )!;
  expect(input).not.toBeNull();
  const files = names.map(
    (n) => new File([greyPng(40, 20).slice()], n, { type: "image/png" }),
  );
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change"));
  });
  await h.settle();
  return { done };
}

async function escape(h: H) {
  await act(async () => {
    viewport().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await h.settle();
}

async function hasImage(h: H, id: ElementId) {
  const [g] = await h.client.elementGeometry([id]);
  return g?.hasImage === true;
}

describe("DL-09.25 — Place a picture", () => {
  test("DL-09.25 — a loaded file names where it would go; over a picture the verb is Replace; Escape leaves the tool, the selection and the artwork", async () => {
    const h = await mount();
    const picture = await frame(h, [100, 300, 200, 460], true);
    // Two items: with one empty frame selected, Place would fill it at
    // once (ED-6) and load nothing.
    await h.select([h.scene.rect, h.scene.oval]);
    const tool = seen.tool;
    const selection = seen.selection;
    const steps = await undoLen(h);
    const from = h.mark();

    const { done } = await load(h, ["fold-detail.png"]);
    expect(contexts(h)[0]).toBe(BAR_CONTEXT.loaded);
    expect(field(h, "place-file")!.textContent).toBe("fold-detail.png");
    // Nothing is named until the pointer is over the canvas.
    expect(
      field(h, "place-destination")!.getAttribute("data-place-destination"),
    ).toBe("none");

    // Over the picture: the destination is named and the verb is Replace;
    // the drop's ghost label says the same beside the pointer.
    await pointer(h, "pointermove", client(h, 380, 150));
    expect(
      field(h, "place-destination")!.getAttribute("data-place-destination"),
    ).toBe("picture");
    expect(field(h, "place-where")!.textContent).toBe("Picture frame");
    expect(field(h, "place-page")!.textContent).toBe("Page 1");
    expect(field(h, "place-destination")!.getAttribute("data-place-verb")).toBe(
      "replace",
    );
    expect(
      document
        .querySelector("[data-drop-intent]")
        ?.getAttribute("data-drop-intent"),
    ).toBe("replace-frame-content");

    // Escape: nothing placed, the cursor put down, the rest as it was.
    await escape(h);
    await done;
    await h.settle();
    expect(contexts(h)).not.toContain(BAR_CONTEXT.loaded);
    expect(document.querySelector("[data-drop-intent]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(await undoLen(h)).toBe(steps);
    expect(seen.tool).toBe(tool);
    expect(seen.selection).toEqual(selection);
    expect(await hasImage(h, picture)).toBe(true);
  });

  test("DL-09.25 — an empty frame takes the file it is clicked on, a page gets a new frame; each placing is one undo step", async () => {
    const h = await mount();
    const empty = await frame(h, [100, 300, 200, 460], false);
    const steps = await undoLen(h);

    const { done } = await load(h, ["a.png", "b.png"]);
    expect(field(h, "place-file")!.textContent).toBe("a.png +1 more");

    // Over the empty frame: it takes the picture.
    await pointer(h, "pointermove", client(h, 380, 150));
    expect(
      field(h, "place-destination")!.getAttribute("data-place-destination"),
    ).toBe("frame");
    expect(field(h, "place-destination")!.getAttribute("data-place-verb")).toBe(
      "place",
    );
    await pointer(h, "pointerdown", client(h, 380, 150));
    await pointer(h, "pointerup", client(h, 380, 150));
    expect(await hasImage(h, empty)).toBe(true);
    expect(await undoLen(h)).toBe(steps + 1);
    expect(seen.selection).toEqual([empty]);

    // The cursor holds the next file; on an empty spot of the page it
    // mints a frame of its own, with its picture, in one step.
    expect(contexts(h)[0]).toBe(BAR_CONTEXT.loaded);
    expect(field(h, "place-file")!.textContent).toBe("b.png");
    await pointer(h, "pointermove", client(h, 60, 500));
    expect(
      field(h, "place-destination")!.getAttribute("data-place-destination"),
    ).toBe("page");
    expect(field(h, "place-where")!.textContent).toBe("New frame");
    await pointer(h, "pointerdown", client(h, 60, 500));
    await pointer(h, "pointerup", client(h, 60, 500));
    await done;
    await h.settle();
    expect(await undoLen(h)).toBe(steps + 2);
    const [minted] = seen.selection;
    expect(minted).toBeDefined();
    expect(minted).not.toEqual(empty);
    expect(await hasImage(h, minted!)).toBe(true);
    expect(contexts(h)).not.toContain(BAR_CONTEXT.loaded);
    // One undo takes the minted frame and its picture away together.
    await h.client.undo();
    await h.settle();
    expect(await h.client.elementGeometry([minted!])).toEqual([]);
    expect(reports).toEqual([]);
  });

  test("DL-09.25 — over a picture, New frame is the explicit other answer: a new frame, the picture kept", async () => {
    const h = await mount();
    const picture = await frame(h, [100, 300, 200, 460], true);
    const steps = await undoLen(h);
    const { done } = await load(h, ["fold-detail.png"]);
    await pointer(h, "pointermove", client(h, 380, 150));
    await h.click(field(h, "place-new-frame")!);
    expect(field(h, "place-new-frame")!.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(field(h, "place-destination")!.getAttribute("data-place-verb")).toBe(
      "place",
    );
    await pointer(h, "pointerdown", client(h, 380, 150));
    await pointer(h, "pointerup", client(h, 380, 150));
    await done;
    await h.settle();
    expect(await undoLen(h)).toBe(steps + 1);
    const [minted] = seen.selection;
    expect(minted).not.toEqual(picture);
    expect(await hasImage(h, minted!)).toBe(true);
    expect(await hasImage(h, picture)).toBe(true);
  });

  test("a locked empty frame is not filled: selected or clicked, the picture goes into a frame of its own", async () => {
    const h = await mount();
    const empty = await frame(h, [100, 300, 200, 460], false);
    const lock = (on: boolean) =>
      h.mutate({
        op: "set",
        args: {
          address: `${empty.kind}:${String(empty.id)}`,
          path: "elementLocked",
          value: { type: "bool", value: on },
        },
      } as Mutation);
    await lock(true);
    await h.select([empty]);
    const { done } = await load(h, ["fold-detail.png"]);
    // It asks where, instead of filling the frame at once.
    expect(contexts(h)[0]).toBe(BAR_CONTEXT.loaded);
    expect(await hasImage(h, empty)).toBe(false);
    const at = client(h, 380, 150);
    await pointer(h, "pointermove", at);
    await pointer(h, "pointerdown", at);
    await pointer(h, "pointerup", at);
    await act(async () => void (await done));
    await h.settle();
    expect(await hasImage(h, empty)).toBe(false);
    expect(seen.selection).toHaveLength(1);
    expect(seen.selection[0]!.id).not.toBe(empty.id);
    expect(await hasImage(h, seen.selection[0]!)).toBe(true);
    expect(reports).toEqual([]);

    // Unlocked, the selected frame takes it at once.
    await lock(false);
    await h.select([empty]);
    await act(async () => {
      await (
        await load(h, ["fold-detail.png"])
      ).done;
    });
    expect(await hasImage(h, empty)).toBe(true);
  });
});
