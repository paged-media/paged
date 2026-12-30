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

// The core tools of Direct Layout 10.02, 10.04 and 10.05 (editor ADR 1255)
// on the mounted canvas over the real engine, each judged by the engine's
// document, the tool in hand, the tools' options and the rail's slots, and
// by what the tool draws before and during the gesture (the overlay):
//
//   10.05  Gradient Feather in hand, Space held pans and released gives
//          the feather back with its opacity ramp; the rail's slots keep
//          the members they remembered; the next drag previews and writes
//          the ramp.
//   10.02  T, P and N typed into a story are text, not tools; out of the
//          story, P is the Pen, whose next clicks make a page path, the
//          first point marked as the close point.
//   10.04  Rotate about a corner, read at the pivot and cancelled, leaves
//          the frame and its picture's crop as they were; Scissors cuts a
//          path once, at the point it showed.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";
import {
  useCanvasClient,
  useContentSelection,
  useSelection,
  type ToolPreviewShape,
} from "@paged-media/shell";
import {
  covers,
  gestureFixture,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";

import { apply } from "../panels/fixtures";
import { useTextEditing } from "../../src/ui/useTextEditing";
import { greyPng } from "../panels/support/png";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

const FEATHER = "paged.tool.gradientFeather";
const MESH = "paged.tool.mesh";
const HAND = "paged.tool.hand";
const PEN = "paged.tool.pen";
const TYPE = "paged.tool.type";

/** A point on page 1, page-local pt `[x, y]`. */
const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

type Shape = ToolPreviewShape & {
  kind?: string;
  text?: string;
  x?: number;
  y?: number;
  shape?: string;
  active?: boolean;
};

/** What the tool-preview slot shows now. */
function preview(m: MountedCanvas): Shape[] {
  const p = m.state.paged.overlaySignals.toolPreview as unknown;
  return (p == null ? [] : Array.isArray(p) ? p : [p]) as Shape[];
}
/** What an overlay layer holds now (null when there is none). */
function layer(m: MountedCanvas, key: string): Shape[] | null {
  const found = m.state.paged.overlaySignals.overlayLayers.find(
    (l) => l.key === key,
  );
  return found ? (found.shapes as Shape[]) : null;
}
const texts = (shapes: readonly Shape[] | null) =>
  (shapes ?? []).filter((s) => s.kind === "text").map((s) => s.text);

/** A key as the browser delivers it to the document. */
async function key(
  type: "keydown" | "keyup",
  init: KeyboardEventInit,
  target: EventTarget = document,
) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }),
    );
  });
}

/** An element's property values by path. */
async function props(m: MountedCanvas, id: ElementId) {
  const p = await m.client.elementProperties(id);
  return Object.fromEntries(
    (p?.entries ?? []).map((e) => [e.path, e.value]),
  ) as Record<string, unknown>;
}

/** The member each rail slot shows (its remembered member). */
const slotFaces = (m: MountedCanvas) =>
  Object.fromEntries(
    [...m.root().querySelectorAll("[data-tool-slot]")].map((e) => [
      e.getAttribute("data-tool-slot"),
      e.getAttribute("data-tool"),
    ]),
  );

describe("DL-10.05 — Core · Color and view: Space during Gradient Feather gives it back as it was", () => {
  test("DL-10.05 — Gradient Feather with an 80 → 20 % ramp, Space held is the Hand; released, the feather is back with the same ramp, the rail's slots remember the same members, and the next drag previews and writes that ramp", async () => {
    covers(
      "tool:paged.tool.gradientFeather",
      "tool:paged.tool.hand",
      "tool:paged.tool.mesh",
    );
    const m = (c = await mountCanvas(gestureFixture("targets")));
    await m.g.tool("paged.tool.select").zoom(1).settle();
    await m.g.click(on(T.frame.at)).settle();
    expect(m.state.elementSelection).toEqual([T.frame.id]);
    // The colour family: Mesh last of its slot, then Gradient Feather.
    await m.g.tool(MESH).settle();
    await m.g.tool(FEATHER).settle();
    const settings = m.state.paged.toolSettings;
    await act(async () => {
      settings.set(FEATHER, "startOpacity", 80);
      settings.set(FEATHER, "endOpacity", 20);
    });
    await m.settle();
    const faces = slotFaces(m);
    expect(faces.gradientSwatch).toBe(MESH);
    expect(faces.gradientFeather).toBe(FEATHER);
    const before = await m.dump();

    // Space held: the Hand; the document and the ramp untouched.
    await key("keydown", { key: " ", code: "Space" });
    expect(m.state.paged.tool.effectiveTool).toBe(HAND);
    await key("keyup", { key: " ", code: "Space" });
    await m.settle();
    expect(m.state.paged.tool.effectiveTool).toBe(FEATHER);
    expect(settings.get(FEATHER)).toEqual({ startOpacity: 80, endOpacity: 20 });
    const after = slotFaces(m);
    expect(after.gradientSwatch).toBe(MESH);
    expect(after.gradientFeather).toBe(FEATHER);
    expect(dumpDiff(before, await m.dump())).toEqual([]);

    // The ramp along the next drag, then in the document.
    await m.g
      .down(on([80, 136]))
      .move(on([140, 136]))
      .move(on([200, 136]))
      .settle();
    expect(texts(preview(m))).toEqual(["80% opacity", "20% opacity"]);
    await m.g.up(on([200, 136])).settle();
    const feather = (await props(m, T.frame.id)).frameGradientFeather as {
      value?: { stops?: { alphaPct: number }[] };
    };
    expect(feather.value?.stops?.map((s) => s.alphaPct)).toEqual([80, 20]);
  });
});

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

/** The text entry as the app's canvas integration mounts it
 *  (`canvas-app-integration.tsx`): typed text goes into the story at the
 *  caret, and Escape out of the text puts the Selection tool in hand. */
function TextEntry() {
  const client = useCanvasClient();
  const selection = useSelection();
  const { contentSelection, setContentSelection, contentSelectionRef } =
    useContentSelection();
  useTextEditing({
    client,
    selection: contentSelection,
    currentSelection: () => contentSelectionRef.current,
    setSelection: setContentSelection,
    onLeaveText: () => selection.setActiveTool("select"),
  });
  return null;
}

async function storyText(m: MountedCanvas, storyId: string) {
  const reply = (await m.client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  } as never)) as {
    payload: {
      content: { paragraphs: Array<{ runs: Array<{ text: string }> }> };
    };
  };
  return reply.payload.content.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
}

describe("DL-10.02 — Core · Type and paths: letters typed are text; out of the text, P is the Pen", () => {
  test("DL-10.02 — T, P and N typed at a caret go into the story and leave the Type tool in hand; Escape leaves the text, P takes the Pen, and its next clicks make a page path, the first point marked as the close point", async () => {
    covers("tool:paged.tool.type", "tool:paged.tool.pen");
    const m = (c = await mountCanvas(gestureFixture("targets"), {
      integration: TextEntry,
    }));
    await m.client.registerFont("Inter", inter);
    const pageId = m.state.handle!.pageIds[0]!;
    const frame = (
      await apply(m.client, {
        op: "insertTextFrame",
        args: { pageId, bounds: [560, 300, 640, 520] },
      } as Mutation)
    ).createdId as ElementId;
    const stories = (await m.client.collection("stories")) as Array<{
      selfId: string;
      frames: string[];
    }>;
    const storyId = stories.find((s) =>
      s.frames.includes(String(frame.id)),
    )!.selfId;
    await apply(m.client, {
      op: "insertText",
      args: { storyId, offset: 0, text: "Note" },
    } as Mutation);
    await apply(m.client, {
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..4`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
    await m.settle();

    // A caret in the story.
    await m.g
      .tool(TYPE)
      .click(on([400, 572]))
      .settle();
    expect(m.state.paged.contentSelection.contentSelection?.storyId).toBe(
      storyId,
    );
    const surface = document.querySelector<HTMLTextAreaElement>(
      'textarea[data-canvas-surface="text"]',
    )!;
    expect(surface).not.toBeNull();
    const typedBefore = await storyText(m, storyId);

    // T, P and N: three letters of text, the Type tool still in hand.
    for (const letter of ["t", "p", "n"]) {
      await key(
        "keydown",
        { key: letter, code: `Key${letter.toUpperCase()}` },
        surface,
      );
      await act(async () => {
        surface.dispatchEvent(
          new InputEvent("beforeinput", {
            inputType: "insertText",
            data: letter,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await m.settle();
      expect(m.state.paged.tool.effectiveTool).toBe(TYPE);
    }
    const typed = await storyText(m, storyId);
    expect(typed.length).toBe(typedBefore.length + 3);
    expect(typed).toContain("tpn");

    // Out of the text, P is the Pen.
    await key("keydown", { key: "Escape", code: "Escape" }, surface);
    await m.settle();
    expect(m.state.paged.contentSelection.contentSelection).toBeNull();
    await key("keydown", { key: "p", code: "KeyP" });
    await m.settle();
    expect(m.state.paged.tool.effectiveTool).toBe(PEN);

    // The next click starts a page path; from the second point on, the
    // first is marked as the close point, lit when the pointer is on it.
    const beforeDump = await m.dump();
    await m.g.click(on([300, 300])).settle();
    await m.g.click(on([420, 340])).settle();
    await m.g.hover(on([380, 420])).settle();
    const marker = (layer(m, "paged.tool.pen.hint") ?? []).find(
      (s) => s.kind === "handle",
    );
    expect(marker).toMatchObject({ x: 300, y: 300, active: false });
    // The live hint beside the pointer: how to go on, finish and cancel.
    expect(texts(layer(m, "paged.tool.pen.hint"))).toEqual([
      "Click: corner · drag: smooth · Enter: finish · Esc: cancel",
    ]);
    // The next segment, from the last point to the pointer.
    const band = preview(m).at(-1) as { anchors?: { anchor: number[] }[] };
    expect(band.anchors?.at(-1)?.anchor).toEqual([380, 420]);
    await m.g.hover(on([301, 301])).settle();
    expect(
      (layer(m, "paged.tool.pen.hint") ?? []).find((s) => s.kind === "handle"),
    ).toMatchObject({ x: 300, y: 300, active: true });
    expect(texts(layer(m, "paged.tool.pen.hint"))).toEqual(["Close the path"]);
    await key("keydown", { key: "Enter", code: "Enter" });
    await m.settle();
    const afterDump = await m.dump();
    const made = Object.keys(afterDump.anchors).filter(
      (k) => !(k in beforeDump.anchors),
    );
    expect(made).toHaveLength(1);
    const path = afterDump.anchors[made[0]!] as {
      pageId: string;
      anchors: { anchor: [number, number] }[];
    };
    expect(path.pageId).toBe(pageId);
    expect(path.anchors.map((a) => a.anchor)).toEqual([
      [300, 300],
      [420, 340],
    ]);
  });
});

/** Place a 40 × 20 px picture into a frame and crop it, as File ▸ Place
 *  and the Direct Selection tool do. */
async function placeAndCrop(m: MountedCanvas, frame: ElementId) {
  await apply(m.client, {
    op: "placeImage",
    args: { elementId: String(frame.id), uri: "file:///fold.png" },
  } as Mutation);
  await apply(m.client, {
    op: "replaceImageBytes",
    args: { elementId: String(frame.id), bytes: Array.from(greyPng(40, 20)) },
  } as Mutation);
  await apply(m.client, {
    op: "set",
    args: {
      address: `rectangle:${String(frame.id)}`,
      path: "imageContentTransform",
      value: { type: "transform", value: [2, 0, 0, 2, 60, 90] },
    },
  } as Mutation);
  await m.settle();
}

describe("DL-10.04 — Core · Transform and cut: a cancelled rotate changes nothing; Scissors cuts where it showed", () => {
  test("DL-10.04 — the picture frame rotated about its top-left corner reads 0° → 90° at the pivot; Escape leaves its geometry and crop as they were; Scissors then shows a cut point on the path and the click makes one split there", async () => {
    covers("tool:paged.tool.rotate", "tool:paged.tool.scissors");
    const m = (c = await mountCanvas(gestureFixture("targets")));
    await placeAndCrop(m, T.frame.id);
    await m.g.tool("paged.tool.select").zoom(1).settle();
    await m.g.click(on(T.frame.at)).settle();
    expect(m.state.elementSelection).toEqual([T.frame.id]);
    const before = await m.dump();
    const crop = (await props(m, T.frame.id)).imageContentTransform;
    expect(crop).toBeTruthy();
    const bounds = await m.bounds(T.frame.id);

    // A click on the corner sets the pivot there; the drag turns a quarter
    // about it, read at the pivot.
    const corner: [number, number] = [T.frame.box[1], T.frame.box[0]];
    await m.g.tool("paged.tool.rotate").click(on(corner)).settle();
    await m.g
      .down(on([corner[0] + 144, corner[1]]))
      .move(on([corner[0] + 100, corner[1] + 100]))
      .move(on([corner[0], corner[1] + 144]))
      .settle();
    const readout = layer(m, "paged.tool.transform.readout");
    expect(texts(readout)).toEqual(["0° → 90°"]);
    expect(readout!.find((s) => s.kind === "handle")).toMatchObject({
      x: corner[0],
      y: corner[1],
    });

    // Escape: the drag and its readout go, the document is as it was.
    await key("keydown", { key: "Escape", code: "Escape" });
    await m.g.up(on([corner[0], corner[1] + 144])).settle();
    expect(layer(m, "paged.tool.transform.readout")).toBeNull();
    expect(dumpDiff(before, await m.dump())).toEqual([]);
    expect(await m.bounds(T.frame.id)).toEqual(bounds);
    expect((await props(m, T.frame.id)).imageContentTransform).toEqual(crop);

    // Scissors over the open path's first segment: the cut point shown,
    // then cut there, once.
    const [a, b] = [T.path.anchors[0], T.path.anchors[1]];
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 2];
    await m.g.tool("paged.tool.scissors").hover(on(mid)).settle();
    const ring = preview(m).find((s) => s.kind === "handle")!;
    expect(texts(preview(m))).toEqual(["Cut here"]);
    const shownAt: [number, number] = [ring.x!, ring.y!];
    // On the segment, where the pointer is nearest it (the engine answers in
    // single precision).
    const cross =
      (b[0] - a[0]) * (shownAt[1] - a[1]) - (b[1] - a[1]) * (shownAt[0] - a[0]);
    expect(Math.abs(cross) / Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(
      1e-4,
    );
    const pathBefore = await m.client.pathAnchors(T.path.id);
    // One open contour (no subpath starts listed: the one from 0).
    expect(pathBefore?.subpathStarts.length ?? 0).toBeLessThanOrEqual(1);
    expect(pathBefore?.anchors).toHaveLength(3);
    await m.g.click(on(mid)).settle();
    const cut = (await m.client.pathAnchors(T.path.id))!;
    // One split: two open contours that meet at the point shown.
    expect(cut.subpathStarts).toEqual([0, 2]);
    expect(cut.subpathOpen).toEqual([true, true]);
    // To the hundredth of a point: the engine keeps single precision.
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const pts = cut.anchors.map((p) => p.anchor.map(r2));
    const at = shownAt.map(r2);
    expect(pts).toEqual([
      [a[0], a[1]],
      at,
      at,
      [b[0], b[1]],
      [T.path.anchors[2][0], T.path.anchors[2][1]],
    ]);
  });
});
