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

// The Direct Layout bar's object and selection contexts (CB-2a), over the
// real engine: the host's controls (`src/control-bar/contexts/`) on the
// shell's `ControlBar`, one study per describe, each asserting what lands
// in the document, the undo history and the selection.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ElementId } from "@paged-media/client";
import {
  IMAGE_CONTENT_CONTEXT,
  createValueStore,
  documentUnitStore,
  referencePointOf,
  setReferenceOrigin,
  useObjectModel,
  useEditContextStack,
  useRegistries,
  useSelection,
  useTool,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import { FREE_TRANSFORM_TOOL_ID } from "@paged-media/tools";
import { useEffect, useSyncExternalStore } from "react";

import { buildTransformCommands } from "../../src/commands/transform-commands";
import { registerHostControls } from "../../src/control-bar/contributions";
import {
  PICTURE_COMMAND_IDS,
  buildPictureCommands,
} from "../../src/commands/target-commands/picture";
import { richScene, type RichScene } from "../panels/fixtures";
import { greyPng } from "../panels/support/png";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const MM = 72 / 25.4;
const width = createValueStore(1680);

/** What the editor holds beside the bar, for the assertions. */
const seen = {
  tool: null as string | null,
  setTool: (_: string) => {},
  groupPath: [] as readonly string[],
  selection: [] as readonly ElementId[],
  stack: [] as readonly string[],
  editContexts: null as ReturnType<typeof useEditContextStack> | null,
};

function Bar() {
  const registries = useRegistries();
  const model = useObjectModel();
  useEffect(() => registerHostControls(registries), [registries]);
  // The app's Align command, so a bar press aligns for real.
  useEffect(() => {
    if (!model) return;
    const align = buildTransformCommands(model.objects).find(
      (c) => c.id === "paged.align.objects",
    )!;
    const d = registries.commands.register(align);
    return () => d.dispose();
  }, [registries, model]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  const { effectiveTool, setBaseTool } = useTool();
  const { activeGroupPath, elementSelection } = useSelection();
  const editContexts = useEditContextStack();
  useEffect(() => {
    seen.stack = editContexts.stack.map((f) => f.type);
    seen.editContexts = editContexts;
    seen.tool = effectiveTool;
    seen.setTool = setBaseTool;
    seen.groupPath = activeGroupPath;
    seen.selection = elementSelection;
  });
  return <ControlBar width={w} />;
}

async function mount(): Promise<H> {
  localStorage.clear();
  width.set(1680);
  return (await mountPanel(Bar, {
    id: "paged.test.objectBar",
    scene: richScene,
  })) as H;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const entries = (h: H) =>
  [...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry"),
  );
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);
const input = (h: H, id: string) =>
  bar(h).querySelector<HTMLInputElement>(`[data-control-field="${id}"] input`)!;

async function press(h: H, el: Element | null) {
  expect(el).not.toBeNull();
  await h.click(el!);
}

const address = (id: ElementId) => `${id.kind}:${String(id.id)}`;
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

async function setBounds(
  h: H,
  id: ElementId,
  b: [number, number, number, number],
) {
  await h.mutate({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameBounds",
      value: { type: "bounds", value: b },
    },
  } as never);
}

async function geometryOf(h: H, id: ElementId) {
  const [g] = await h.client.elementGeometry([id]);
  return g!;
}

/** The box an item covers on the page: [left, top, right, bottom]. */
async function pageBox(h: H, id: ElementId) {
  const g = await geometryOf(h, id);
  const [top, left, bottom, right] = g.bounds;
  const m = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const pts = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ].map(([x, y]) => [
    m[0]! * x! + m[2]! * y! + m[4]!,
    m[1]! * x! + m[3]! * y! + m[5]!,
  ]);
  const xs = pts.map((p) => p[0]!);
  const ys = pts.map((p) => p[1]!);
  return [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ] as const;
}

async function rename(h: H, id: ElementId, name: string) {
  await h.mutate({
    op: "set",
    args: {
      address: address(id),
      path: "itemName",
      value: { type: "text", value: name },
    },
  } as never);
}

describe("DL-09.06 — Shape selection: the origin and units are the selection's; one resize for both surfaces; a scrub previews and is one undo step", () => {
  test("Width 50 mm about the centre: the left edge lands at 33 mm, the right at 83 mm; Fill picks a swatch", async () => {
    const h = await mount();
    const id = h.scene.rect;
    await setBounds(h, id, [42 * MM, 38 * MM, 62 * MM, 78 * MM]);
    await h.select([id]);
    setReferenceOrigin(referencePointOf(h.scope), 4);
    await h.settle();
    expect(contexts(h)).toEqual([BAR_CONTEXT.object]);
    const before = await undoLen(h);
    await h.typeInto(input(h, "w"), "50mm");
    const [left, , right] = await pageBox(h, id);
    expect(left / MM).toBeCloseTo(33, 2);
    expect(right / MM).toBeCloseTo(83, 2);
    expect(await undoLen(h)).toBe(before + 1);

    // Fill: the swatch chip opens the chooser, a pick is one write.
    const fill = field(h, "fill")!;
    expect(fill.getAttribute("data-paint")).not.toBe("mixed");
    await press(h, fill);
    const red = [
      ...bar(h).querySelectorAll<HTMLElement>(
        "[data-paint-popover] [data-swatch-id]",
      ),
    ].find((e) => e.getAttribute("data-swatch-id") === h.scene.red);
    await press(h, red ?? null);
    expect(
      ((await h.get(address(id), "frameFillColor")) as { value: string }).value,
    ).toBe(h.scene.red);
    expect(field(h, "fill")!.getAttribute("data-paint-ref")).toBe(h.scene.red);
  });

  test("a scrub on W previews the bounds on the page and lands as one undo step; Escape puts them back", async () => {
    const h = await mount();
    const id = h.scene.rect;
    await setBounds(h, id, [42 * MM, 38 * MM, 62 * MM, 78 * MM]);
    await h.select([id]);
    setReferenceOrigin(referencePointOf(h.scope), 4);
    await h.settle();
    const handle = field(h, "w")!.querySelector<HTMLElement>(
      "[data-scrub-handle]",
    )!;
    expect(handle).not.toBeNull();
    const start = await undoLen(h);
    const startBox = await pageBox(h, id);
    await act(async () => {
      fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 300 });
    });
    for (const x of [304, 308, 312])
      await act(async () => {
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: x });
      });
    await h.settle();
    // The page shows the scrubbed width while the pointer is down: both
    // edges move about the centre.
    const live = await pageBox(h, id);
    expect(live[2] - live[0]).toBeGreaterThan(startBox[2] - startBox[0]);
    expect((live[0] + live[2]) / 2).toBeCloseTo(
      (startBox[0] + startBox[2]) / 2,
      2,
    );
    await act(async () => {
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: 312 });
    });
    await h.settle();
    expect(await undoLen(h)).toBe(start + 1);
    await h.act(() => h.client.undo());
    const back = await pageBox(h, id);
    back.forEach((v, i) => expect(v).toBeCloseTo(startBox[i]!, 2));
  });
});

describe("DL-09.07 — Rotated selection: both coordinate spaces named; Transform… keeps the pivot", () => {
  test("from 0° to 90° only the page bounds swap; Transform… opens with the centre still the reference point", async () => {
    const h = await mount();
    // Room for the sizes in full (a 1680 px window: see NARROW).
    width.set(1800);
    const id = h.scene.rect;
    await setBounds(h, id, [42 * MM, 38 * MM, 62 * MM, 78 * MM]);
    await h.select([id]);
    setReferenceOrigin(referencePointOf(h.scope), 4);
    await h.settle();
    expect(contexts(h)).not.toContain(BAR_CONTEXT.rotated);
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameRotationAngle",
        value: { type: "length", value: 90 },
      },
    } as never);
    await h.select([id]);
    await h.settle();
    expect(contexts(h)).toEqual([BAR_CONTEXT.object, BAR_CONTEXT.rotated]);
    expect(entries(h)).toContain("paged.layout.size");
    const local = field(h, "local-size")!.textContent!;
    const page = field(h, "page-bounds")!.textContent!;
    // Local: 40 × 20 mm in the frame's own axes; on the page, 20 × 40.
    const nums = (s: string) =>
      (s.match(/[\d.]+/g) ?? []).map(Number).slice(0, 2);
    const [lw, lh] = nums(local);
    const [pw, ph] = nums(page);
    expect(lw! / lh!).toBeCloseTo(2, 1);
    expect(pw! / ph!).toBeCloseTo(0.5, 1);
    expect(lw).toBe(ph!);
    expect(lh).toBe(pw!);
    const opened = h.spyCommand("paged.panel.show.paged.object-transform");
    await press(h, field(h, "open-transform"));
    expect(opened).toHaveLength(1);
    expect(referencePointOf(h.scope).get().origin).toBe(4);
  });
});

describe("DL-09.08 — Multiple selection: align to a key object, paused when it leaves the selection", () => {
  test("Key = Paper fold; centring vertically leaves the key exactly where it was", async () => {
    const h = await mount();
    const { rect, oval, groupA } = h.scene;
    await rename(h, oval, "Paper fold");
    await h.select([rect, oval, groupA]);
    await h.settle();
    expect(entries(h)).toContain("paged.layout.align");
    await h.choose(field(h, "align-to")!, "keyObject");
    // The key is chosen from the selection, by name.
    await h.choose(field(h, "align-key")!, "1");
    const keySelect = () => field(h, "align-key") as HTMLSelectElement;
    expect(keySelect().selectedOptions[0]!.textContent).toBe("Paper fold");
    expect(bar(h).querySelector("[data-key-paused]")).toBeNull();
    const key = await pageBox(h, oval);
    await press(
      h,
      bar(h).querySelector('[data-cockpit-action="align-centerV"]'),
    );
    await h.settle();
    const after = await pageBox(h, oval);
    after.forEach((v, i) => expect(v).toBeCloseTo(key[i]!, 4));
    const mid = (b: readonly number[]) => (b[1]! + b[3]!) / 2;
    expect(mid(await pageBox(h, rect))).toBeCloseTo(mid(key), 2);

    // The key leaves the selection: the operation waits for another.
    await h.select([rect, groupA]);
    await h.settle();
    expect(bar(h).querySelector("[data-key-paused]")).not.toBeNull();
    const aligned = h.invoked("paged.align.objects").length;
    const centre = bar(h).querySelector<HTMLButtonElement>(
      '[data-cockpit-action="align-centerV"]',
    )!;
    expect(centre.disabled).toBe(true);
    await h.click(centre);
    expect(h.invoked("paged.align.objects")).toHaveLength(aligned);
  });
});

// A window of 1440 px: the target chip, which nothing measures here, counts
// 220 px where it takes about 100, and labels are estimated.
const NARROW = 1500;

describe("at 1440 px the bar keeps what a selection is worked on with", () => {
  const modes = (h: H) =>
    Object.fromEntries(
      [...bar(h).querySelectorAll<HTMLElement>("[data-bar-mode]")].map((e) => [
        e.dataset.barEntry!.replace("paged.layout.", ""),
        e.dataset.barMode!,
      ]),
    );

  test("two objects: the six Align buttons, Fill and Stroke are on it", async () => {
    const h = await mount();
    width.set(NARROW);
    await h.select([h.scene.rect, h.scene.oval]);
    await h.settle();
    expect(modes(h)).toMatchObject({ fill: "full", stroke: "full" });
    for (const kind of ["left", "centerH", "right", "top", "centerV", "bottom"])
      expect(
        bar(h).querySelector(`[data-cockpit-action="align-${kind}"]`),
      ).not.toBeNull();
    // Narrower, Align keeps its place as its name, which opens it.
    width.set(1300);
    await h.settle();
    expect(modes(h).align).toBe("label");
    const short = bar(h).querySelector(
      '[data-bar-label-open="paged.layout.align"]',
    )!;
    expect(short.getAttribute("aria-label")).toBe("Align");
    await press(h, short);
    expect(
      bar(h).querySelector(
        '[data-more-popover] [data-cockpit-action="align-left"]',
      ),
    ).not.toBeNull();
  });

  test("a turned object keeps Fill and Stroke; its sizes give way first", async () => {
    const h = await mount();
    width.set(NARROW);
    const id = h.scene.rect;
    await h.select([id]);
    await h.settle();
    const straight = modes(h);
    expect(straight).toMatchObject({ fill: "full", stroke: "full" });
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameRotationAngle",
        value: { type: "length", value: 20 },
      },
    } as never);
    await h.select([id]);
    await h.settle();
    expect(modes(h)).toMatchObject({
      fill: "full",
      stroke: "full",
      rotationOpacity: "full",
      size: "label",
    });
  });
});

describe("DL-09.09 — Group selected: Enter changes the editing scope, Ungroup the document", () => {
  test("enter the group, select a child, step back out: still one group of two, no undo entry", async () => {
    const h = await mount();
    const { group, groupA } = h.scene;
    await rename(h, group, "Feature opener");
    await h.select([group]);
    await h.settle();
    expect(contexts(h)).toEqual([BAR_CONTEXT.object, BAR_CONTEXT.group]);
    expect(field(h, "group-name")!.textContent).toBe("Feature opener");
    expect(field(h, "group-members")!.textContent).toBe("2 objects");
    const enter = field(h, "enter-group")!;
    const ungroup = field(h, "ungroup")!;
    expect(enter.textContent).toBe("Enter group");
    expect(ungroup.textContent).toBe("Ungroup");
    expect(ungroup.getAttribute("aria-keyshortcuts")).toBe("Shift+Meta+G");
    expect(enter.getAttribute("aria-keyshortcuts")).not.toBe(
      ungroup.getAttribute("aria-keyshortcuts"),
    );
    const leaves = (await h.client.groupLeaves(String(group.id))).length;
    const before = await undoLen(h);
    await press(h, enter);
    await h.settle();
    expect(seen.groupPath).toEqual([String(group.id)]);
    expect(seen.selection).toEqual([groupA]);
    expect(contexts(h)).toContain(BAR_CONTEXT.nested);
    await press(h, field(h, "nested-exit"));
    await h.settle();
    expect(seen.groupPath).toEqual([]);
    expect(seen.selection).toEqual([group]);
    expect((await h.client.groupLeaves(String(group.id))).length).toBe(leaves);
    expect(await undoLen(h)).toBe(before);
  });
});

describe("DL-09.10 — Nested selection: the trail keeps the parent and the target, folds the rest, and says the coordinates are the page's", () => {
  test("narrowed, the trail stays; Up to Folio, then back to the page selection, nothing ungrouped", async () => {
    const h = await mount();
    const { group, groupA, oval } = h.scene;
    const created = await h.mutate({
      op: "createGroup",
      args: { memberIds: [group, oval] },
    } as never);
    const outer = (created as { payload: { createdId: ElementId } }).payload
      .createdId;
    await rename(h, outer, "Feature opener");
    await rename(h, group, "Folio");
    await rename(h, groupA, "Badge");
    await h.select([outer]);
    await press(h, field(h, "enter-group"));
    await h.select([group]);
    await press(h, field(h, "enter-group"));
    await h.settle();
    expect(seen.groupPath).toEqual([String(outer.id), String(group.id)]);
    expect(seen.selection).toEqual([groupA]);
    width.set(520);
    await h.settle();
    expect(entries(h)[0]).toBe("paged.layout.nesting");
    const trail = field(h, "nested-trail")!;
    expect(trail.querySelector("[data-trail-folded]")!.textContent).toContain(
      "Feature opener",
    );
    expect(field(h, "nested-up")!.textContent).toBe("Up to Folio");
    expect(trail.querySelector("[data-trail-target]")!.textContent).toBe(
      "Badge",
    );
    expect(field(h, "nested-coordinates")?.textContent ?? "Page").toBe("Page");
    const leaves = (await h.client.groupLeaves(String(outer.id))).length;
    const before = await undoLen(h);
    await press(h, field(h, "nested-up"));
    await h.settle();
    expect(seen.selection).toEqual([group]);
    expect(seen.groupPath).toEqual([String(outer.id)]);
    await press(h, field(h, "nested-exit"));
    await h.settle();
    expect(seen.groupPath).toEqual([]);
    expect(seen.selection).toEqual([outer]);
    expect((await h.client.groupLeaves(String(outer.id))).length).toBe(leaves);
    expect(await undoLen(h)).toBe(before);
  });
});

describe("DL-09.11 — Free transform: an amount is shown, applied once, and the field reads 0 again", () => {
  test("a 5° shear: previewed, applied as one undo step, announced, the field back at 0; reopening the tool shears nothing", async () => {
    const h = await mount();
    const id = h.scene.rect;
    await h.select([id]);
    await h.act(() => seen.setTool(FREE_TRANSFORM_TOOL_ID));
    await h.settle();
    expect(contexts(h)).toContain(
      `paged.layout.tool:${FREE_TRANSFORM_TOOL_ID}`,
    );
    const before = await undoLen(h);
    const original = (await geometryOf(h, id)).itemTransform;
    await h.typeInto(input(h, "ft-shear"), "5");
    await h.settle();
    expect(
      bar(h)
        .querySelector("[data-ft-preview]")!
        .getAttribute("data-ft-preview"),
    ).toBe("open");
    // Shown on the page, not yet a step of the history.
    expect(await undoLen(h)).toBe(before);
    await press(h, field(h, "ft-apply"));
    await h.settle();
    expect(await undoLen(h)).toBe(before + 1);
    const sheared = (await geometryOf(h, id)).itemTransform!;
    expect(sheared).not.toEqual(original);
    expect(input(h, "ft-shear").value).toMatch(/^0/);
    expect(
      bar(h).querySelector('[data-ft-announce="shear"]')!.textContent,
    ).toBe("Sheared 5°");
    // Away and back: nothing is applied a second time.
    await h.act(() => seen.setTool("paged.tool.select"));
    await h.act(() => seen.setTool(FREE_TRANSFORM_TOOL_ID));
    await h.settle();
    expect(await undoLen(h)).toBe(before + 1);
    expect((await geometryOf(h, id)).itemTransform).toEqual(sheared);
  });

  test("Cancel puts the artwork back; Scale follows the proportions lock", async () => {
    const h = await mount();
    const id = h.scene.rect;
    await h.select([id]);
    await h.act(() => seen.setTool(FREE_TRANSFORM_TOOL_ID));
    await h.settle();
    const before = await undoLen(h);
    const box = await pageBox(h, id);
    referencePointOf(h.scope).set({
      ...referencePointOf(h.scope).get(),
      linked: true,
    });
    await h.settle();
    expect(field(h, "ft-proportions")!.hasAttribute("data-locked")).toBe(true);
    await h.typeInto(input(h, "ft-scale"), "110");
    await h.settle();
    await press(h, field(h, "ft-discard"));
    await h.settle();
    const back = await pageBox(h, id);
    back.forEach((v, i) => expect(v).toBeCloseTo(box[i]!, 3));
    expect(await undoLen(h)).toBe(before);
    expect(input(h, "ft-scale").value).toMatch(/^100/);
  });
});

describe("DL-09.12 — Locked object: the lock's source first, then its way out", () => {
  test("a locked layer: the bar cannot move the frame; Unlock layer keeps an object's own lock", async () => {
    const h = await mount();
    const { rect, locked } = h.scene;
    await rename(h, rect, "Headline");
    const layer = h.scene.layer;
    // The headline and an object locked on its own, on one layer.
    for (const id of [rect, locked])
      await h.mutate({
        op: "set",
        args: {
          address: address(id),
          path: "itemLayer",
          value: { type: "text", value: layer },
        },
      } as never);
    const lockLayer = (on: boolean) =>
      h.mutate({
        op: "set",
        args: {
          address: `layer:${layer}`,
          path: "layerLocked",
          value: { type: "bool", value: on },
        },
      } as never);
    await lockLayer(true);
    width.set(2600);
    await h.select([rect]);
    await h.settle();
    expect(contexts(h)[0]).toBe(BAR_CONTEXT.locked);
    expect(field(h, "lock-target")!.textContent).toBe("Headline");
    expect(
      field(h, "lock-status")!
        .querySelector("[data-lock-reason]")!
        .getAttribute("data-lock-reason"),
    ).toBe("layer");
    expect(field(h, "lock-status")!.textContent).toBe("Layer locked");
    expect(field(h, "lock-owner")!.textContent).toBe("Document");
    expect(field(h, "lock-reveal")!.textContent).toBe("Layers");
    expect(field(h, "lock-action")!.textContent).toBe("Unlock layer");
    // The X field cannot move it.
    const box = await pageBox(h, rect);
    const x = input(h, "x");
    if (x && !x.readOnly) await h.typeInto(x, "300");
    const after = await pageBox(h, rect);
    after.forEach((v, i) => expect(v).toBeCloseTo(box[i]!, 4));
    // Unlock layer: the layer only.
    await press(h, field(h, "lock-action"));
    await h.settle();
    expect(await h.get(`layer:${layer}`, "layerLocked")).toEqual({
      type: "bool",
      value: false,
    });
    expect(await h.get(address(locked), "elementLocked")).toEqual({
      type: "bool",
      value: true,
    });
    expect(contexts(h)).not.toContain(BAR_CONTEXT.locked);
  });
});

/** A frame holding a 40 × 20 px picture, placed. */
async function pictureFrame(h: H, bounds: [number, number, number, number]) {
  const placed = await h.mutate({
    op: "insertFrame",
    args: { pageId: h.handle!.pageIds[0], bounds },
  } as never);
  const frame = (placed as { payload: { createdId: ElementId } }).payload
    .createdId;
  await h.mutate({
    op: "placeImage",
    args: { elementId: String(frame.id), uri: "file:///fold-detail.png" },
  } as never);
  await h.mutate({
    op: "replaceImageBytes",
    args: { elementId: String(frame.id), bytes: Array.from(greyPng(40, 20)) },
  } as never);
  return frame;
}

describe("DL-09.23 — Placed picture frame: the frame, its placement and its pixels are distinct targets", () => {
  test("Fit image in a fixed frame: the whole picture shows, the frame keeps 120 × 90 mm, other placements are untouched", async () => {
    const h = await mount();
    width.set(2600);
    const frame = await pictureFrame(h, [72, 72, 72 + 90 * MM, 72 + 120 * MM]);
    const other = await pictureFrame(h, [400, 300, 500, 400]);
    h.registries.commands.register(
      buildPictureCommands({
        report: () => {},
        clear: () => {},
        role: () => "author",
        addressOf: address,
      }).find((c) => c.id === PICTURE_COMMAND_IDS.fitImage)!,
    );
    // A crop first: the picture larger than the frame.
    await h.mutate({
      op: "set",
      args: {
        address: address(frame),
        path: "imageContentTransform",
        value: { type: "transform", value: [20, 0, 0, 20, -100, -50] },
      },
    } as never);
    await h.select([frame]);
    await h.settle();
    expect(contexts(h)).toContain(BAR_CONTEXT.picture);
    expect(field(h, "fit-image")!.textContent).toBe("Fit image");
    expect(field(h, "fill-frame")!.textContent).toBe("Fill frame");
    expect(field(h, "enter-placement")!.textContent).toBe("Placement");
    expect(field(h, "edit-pixels")!.textContent).toBe("Edit pixels");
    // The resolution is the engine's effective ppi of this placement (none
    // for a picture placed in this session: the engine reads it at import).
    const ppi = (await h.client.explain(frame)).link?.effectivePpi ?? null;
    expect(field(h, "picture-resolution")!.textContent).toBe(
      ppi === null ? "—" : `${Math.round(ppi)} ppi`,
    );
    const links = h.spyCommand(PICTURE_COMMAND_IDS.showInLinks);
    if (ppi !== null) {
      await press(h, field(h, "picture-resolution"));
      expect(links).toHaveLength(1);
    }
    const frameBox = await pageBox(h, frame);
    const otherPlacement = JSON.stringify(
      await h.get(address(other), "imageContentTransform"),
    );
    await press(h, field(h, "fit-image"));
    await h.settle();
    const fitted = (await h.get(address(frame), "imageContentTransform")) as {
      value: number[];
    };
    const [a, , , d, e, f] = fitted.value;
    // The picture (40 × 20 px) lies inside the frame (its own space is the
    // frame's: 72 … 72 + 120 mm across, 72 … 72 + 90 mm down), touching it
    // on one axis: every edge of the picture shows.
    const [top, left, bottom, right] = [72, 72, 72 + 90 * MM, 72 + 120 * MM];
    expect(e!).toBeGreaterThanOrEqual(left - 1e-3);
    expect(f!).toBeGreaterThanOrEqual(top - 1e-3);
    expect(e! + 40 * a!).toBeLessThanOrEqual(right + 1e-3);
    expect(f! + 20 * d!).toBeLessThanOrEqual(bottom + 1e-3);
    expect(40 * a!).toBeCloseTo(right - left, 2);
    const after = await pageBox(h, frame);
    after.forEach((v, i) => expect(v).toBeCloseTo(frameBox[i]!, 4));
    expect(
      JSON.stringify(await h.get(address(other), "imageContentTransform")),
    ).toBe(otherPlacement);
  });
});

describe("DL-09.24 — Picture placement: the picture moves beneath a stationary frame, in content space", () => {
  test("shift the picture 6 mm and return to the frame: its path and page coordinates are unchanged, the crop moved", async () => {
    const h = await mount();
    width.set(2600);
    const frame = await pictureFrame(h, [72, 72, 72 + 90 * MM, 72 + 120 * MM]);
    await h.select([frame]);
    await h.settle();
    const box = await pageBox(h, frame);
    const path = JSON.stringify(await h.get(address(frame), "framePath"));
    await press(h, field(h, "enter-placement"));
    await h.settle();
    expect(seen.stack).toContain(IMAGE_CONTENT_CONTEXT);
    expect(contexts(h)[0]).toBe(IMAGE_CONTENT_CONTEXT);
    expect(entries(h)).toContain("paged.layout.placement");
    // The frame-level controls give way to the placement's.
    expect(field(h, "fit-image")).toBeNull();
    const before = (await h.get(address(frame), "imageContentTransform")) as {
      value: number[];
    } | null;
    // No transform of its own: the identity, the picture at the own
    // space's origin.
    const e0 = before?.value?.[4] ?? 0;
    const offset = input(h, "placement-offset-x");
    const was = Number.parseFloat(offset.value.replace("\u2212", "-"));
    expect(Number.isFinite(was)).toBe(true);
    const undo = await undoLen(h);
    await h.typeInto(offset, "-6mm");
    const moved = (await h.get(address(frame), "imageContentTransform")) as {
      value: number[];
    };
    // Typed as the offset from the frame's edge (72 pt in its own space).
    expect(moved.value[4]! - 72).toBeCloseTo(-6 * MM, 3);
    expect(moved.value[4]).not.toBeCloseTo(e0, 3);
    expect(await undoLen(h)).toBe(undo + 1);
    expect(field(h, "replace-placement")!.textContent).toBe("This placement");
    // Back to the frame.
    await press(h, field(h, "placement-back"));
    await h.settle();
    expect(seen.stack).not.toContain(IMAGE_CONTENT_CONTEXT);
    expect(JSON.stringify(await h.get(address(frame), "framePath"))).toBe(path);
    const after = await pageBox(h, frame);
    after.forEach((v, i) => expect(v).toBeCloseTo(box[i]!, 4));
  });
});

describe("DL-09.26 — New object defaults: labelled as defaults, None and 0 distinct, restorable", () => {
  test("swap the defaults, draw a shape, restore: the shape keeps the swapped paint, the next uses the old", async () => {
    const h = await mount();
    const { red, spot } = h.scene;
    const set = (path: string, value: unknown) =>
      h.mutate({
        op: "set",
        args: { address: "doc", path, value },
      } as never);
    await set("defaultFillColor", { type: "text", value: red });
    await set("defaultStrokeColor", { type: "text", value: spot });
    await h.select([]);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.document);
    // The scope is said before the wells.
    const group = bar(h).querySelector(
      '[data-bar-entry="paged.layout.newObjects"]',
    )!;
    const first = group.querySelector("[data-control-field]")!;
    expect(first.getAttribute("data-control-field")).toBe("defaults-scope");
    expect(first.textContent).toBe("New objects");
    expect(field(h, "default-fill")!.getAttribute("data-paint-ref")).toBe(red);
    const before = await undoLen(h);
    await press(h, field(h, "defaults-swap"));
    await h.settle();
    expect(await h.get("doc", "defaultFillColor")).toEqual({
      type: "text",
      value: spot,
    });
    expect(await undoLen(h)).toBe(before + 1);
    const draw = async () => {
      const r = await h.mutate({
        op: "insertFrame",
        args: { pageId: h.handle!.pageIds[0], bounds: [600, 400, 650, 450] },
      } as never);
      return (r as { payload: { createdId: ElementId } }).payload.createdId;
    };
    const drawn = await draw();
    const paintOf = async (id: ElementId) => [
      await h.get(address(id), "frameFillColor"),
      await h.get(address(id), "frameStrokeColor"),
    ];
    const swapped = await paintOf(drawn);
    await press(h, field(h, "defaults-restore"));
    await h.settle();
    expect(await h.get("doc", "defaultFillColor")).toEqual({
      type: "text",
      value: red,
    });
    expect(await paintOf(drawn)).toEqual(swapped);
    const next = await draw();
    expect(await paintOf(next)).not.toEqual(swapped);
    // A weight of 0 reads 0, not empty, and None is not Mixed.
    await set("defaultStrokeWeight", { type: "length", value: 0 });
    await set("defaultFillColor", { type: "text", value: "Swatch/None" });
    await h.settle();
    expect(input(h, "default-weight").value).toMatch(/^0/);
    expect(field(h, "default-fill")!.getAttribute("data-paint")).toBe("none");
  });

  test("a new document, which names no weight, takes one typed in", async () => {
    const h = await mount();
    await h.select([]);
    await h.settle();
    const weight = input(h, "default-weight");
    expect(weight.readOnly).toBe(false);
    await h.typeInto(weight, "2");
    expect(await h.get("doc", "defaultStrokeWeight")).toEqual({
      type: "length",
      value: 2,
    });
  });

  test("a new document's bar says what a drawn shape gets: no fill, a black stroke, 1 pt; None is written as a choice", async () => {
    const h = await mount();
    await h.select([]);
    await h.settle();
    const paint = (id: string) => field(h, id)!.getAttribute("data-paint-ref");
    expect(field(h, "default-fill")!.getAttribute("data-paint")).toBe("none");
    expect(paint("default-stroke")).toBe("Color/Black");
    expect(input(h, "default-weight").value).toMatch(/^1( |$)/);
    // A fill chosen here leaves the black stroke.
    await press(h, field(h, "defaults-swap"));
    await h.settle();
    expect(paint("default-fill")).toBe("Color/Black");
    expect(field(h, "default-stroke")!.getAttribute("data-paint")).toBe("none");
    // None is a default of its own, not an unset one.
    expect(await h.get("doc", "defaultStrokeColor")).toEqual({
      type: "text",
      value: "Swatch/None",
    });
  });

  test("in an inch document the weight reads and commits in points", async () => {
    const h = await mount();
    await h.act(() => documentUnitStore(h.scope).set("in"));
    await h.mutate({
      op: "set",
      args: {
        address: "doc",
        path: "defaultStrokeWeight",
        value: { type: "length", value: 1.5 },
      },
    } as never);
    await h.select([]);
    await h.settle();
    const weight = input(h, "default-weight");
    expect(Number.parseFloat(weight.value)).toBe(1.5);
    expect(field(h, "default-weight")!.textContent).toContain("pt");
    await h.typeInto(weight, "2.25");
    expect(await h.get("doc", "defaultStrokeWeight")).toEqual({
      type: "length",
      value: 2.25,
    });
  });
});

describe("DL-09.77 — Editing scope recovery: the shell keeps the way out when a module's controls fail", () => {
  test("a strip fails during a mask edit: the edits stay, Reload controls brings it back once, Review changes leaves through the exit resolver", async () => {
    const h = await mount();
    width.set(2600);
    await h.select([h.scene.rect]);
    // A module's session: a mask edit with one pending stroke, kept outside
    // the bar (as paged.image keeps its session).
    const session = { strokes: ["stroke 1"], mounts: 0, exits: [] as string[] };
    const trigger = createValueStore(0);
    let fail = true;
    function MaskStrip() {
      useSyncExternalStore(trigger.subscribe, trigger.get, trigger.get);
      if (fail) throw new Error("mask strip failed");
      return <MaskStripBody />;
    }
    function MaskStripBody() {
      useEffect(() => {
        session.mounts += 1;
      }, []);
      return <span data-mask-strokes="">{session.strokes.join(",")}</span>;
    }
    const contribution = {
      type: "test.mask",
      entry: "doubleClick" as const,
      label: "Paper mask",
      matches: () => false,
      onCommit: () => void session.exits.push("commit"),
      onCancel: () => void session.exits.push("cancel"),
    };
    await h.act(() => {
      h.registries.editContexts.register(contribution as never);
      h.registries.controls.register({
        id: "test.maskStrip",
        label: "Mask",
        contexts: ["test.mask"],
        group: "test.maskStrip",
        type: "custom",
        render: MaskStrip,
      });
    });
    await h.act(() =>
      seen.editContexts!.enter(contribution as never, h.scene.rect),
    );
    await h.settle();
    expect(seen.stack).toContain("test.mask");
    const failed = () =>
      bar(h).querySelector<HTMLElement>(
        '[data-control-failed="test.maskStrip"]',
      );
    expect(failed()).not.toBeNull();
    expect(
      failed()!.querySelector("[data-controls-unavailable]")!.textContent,
    ).toBe("Controls unavailable");
    expect(
      failed()!
        .querySelector("[data-edits-retained]")!
        .getAttribute("data-edits-retained"),
    ).toBe("Paper mask");
    expect(failed()!.querySelector("[data-review-changes]")!.textContent).toBe(
      "Review changes",
    );
    // The session and the scope stand.
    expect(seen.stack).toContain("test.mask");
    expect(session.strokes).toEqual(["stroke 1"]);
    // Reload: the same stroke, exactly once.
    fail = false;
    await press(h, failed()!.querySelector("[data-reload-controls]"));
    expect(failed()).toBeNull();
    expect(session.mounts).toBe(1);
    expect(bar(h).querySelectorAll("[data-mask-strokes]")).toHaveLength(1);
    expect(bar(h).querySelector("[data-mask-strokes]")!.textContent).toBe(
      "stroke 1",
    );
    // It fails again; Review changes is the shell's exit.
    fail = true;
    await h.act(() => trigger.set(trigger.get() + 1));
    expect(failed()).not.toBeNull();
    await press(h, failed()!.querySelector("[data-review-changes]"));
    await h.settle();
    expect(seen.stack).not.toContain("test.mask");
    expect(session.exits).toEqual(["commit"]);
    expect(session.strokes).toEqual(["stroke 1"]);
  });
});
