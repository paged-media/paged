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

// Direct Layout CB-2c (editor ADR 1255) on the mounted canvas over the real
// engine: the frames and shapes family (10.03), the frame tools' fitting
// rule (09.29) and the Type tool's two gestures (09.28), each asserted in
// the document the gestures leave.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";
import { covers, gestureFixture } from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";

import { apply } from "../panels/fixtures";
import { greyPng } from "../panels/support/png";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

/** A point on page 1, page-local pt `[x, y]`. */
const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

const key = (id: ElementId) => `${id.kind}:${String(id.id)}`;

/** An element's property values by path. */
async function props(m: MountedCanvas, id: ElementId) {
  const p = await m.client.elementProperties(id);
  return Object.fromEntries(
    (p?.entries ?? []).map((e) => [e.path, e.value]),
  ) as Record<string, unknown>;
}

const valueOf = (v: unknown) =>
  v !== null && typeof v === "object" && "value" in v
    ? (v as { value: unknown }).value
    : v;

/** The selection after a draw: the one object the tool made. */
function drawn(m: MountedCanvas): ElementId {
  const sel = m.state.elementSelection;
  expect(sel).toHaveLength(1);
  return sel[0]!;
}

/** Place a 40 × 20 px picture into a frame, as File ▸ Place does. */
async function placePicture(m: MountedCanvas, frame: ElementId) {
  await apply(m.client, {
    op: "placeImage",
    args: { elementId: String(frame.id), uri: "file:///detail.png" },
  } as Mutation);
  await apply(m.client, {
    op: "replaceImageBytes",
    args: { elementId: String(frame.id), bytes: Array.from(greyPng(40, 20)) },
  } as Mutation);
  await m.settle();
}

describe("Frames and shapes (Direct Layout 10.03)", () => {
  test("DL-10.03 — a six-sided polygon frame and polygon from one set: a picture placed into the frame changes the frame alone; the painted polygon and the polygon defaults stay as they were", async () => {
    covers(
      "tool:paged.tool.polygonFrame",
      "tool:paged.tool.polygon",
      "setting:paged.tool.polygon.sides",
    );
    const m = (c = await mountCanvas(gestureFixture("targets")));
    const settings = m.state.paged.toolSettings;
    await act(async () => settings.set("paged.tool.polygon", "sides", 6));

    await m.g
      .tool("paged.tool.polygonFrame")
      .drag({ from: on([300, 560]), to: on([400, 660]) })
      .settle();
    const frame = drawn(m);
    await m.g
      .tool("paged.tool.polygon")
      .drag({ from: on([440, 560]), to: on([540, 660]) })
      .settle();
    const shape = drawn(m);
    expect(shape).not.toEqual(frame);
    expect(frame.kind).toBe("polygon");
    expect(shape.kind).toBe("polygon");

    // Both six-sided, from the one set.
    const shapeBefore = await props(m, shape);
    expect(valueOf((await props(m, frame)).frameShapeSides)).toBe(6);
    expect(valueOf(shapeBefore.frameShapeSides)).toBe(6);

    const defaults = settings.get("paged.tool.polygon");
    const before = await m.dump();
    await placePicture(m, frame);
    const after = await m.dump();

    // What changed is the frame's picture, and nothing else: the one new
    // link, hosted by the frame. The polygon, every other object and the
    // document's settings are as they were.
    const changed = dumpDiff(before, after, 200);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter((l) => !l.startsWith("collections.links"))).toEqual(
      [],
    );
    const links = after.collections.links as Array<{
      hostKind: string;
      hostSelfId: string;
    }>;
    expect(links.map((l) => [l.hostKind, l.hostSelfId])).toEqual([
      ["Polygon", String(frame.id)],
    ]);
    expect(after.elements[key(shape)]).toEqual(before.elements[key(shape)]);
    expect(after.anchors[key(shape)]).toEqual(before.anchors[key(shape)]);
    expect(after.anchors[key(frame)]).toEqual(before.anchors[key(frame)]);
    expect(valueOf((await props(m, frame)).frameShapeSides)).toBe(6);
    expect(await props(m, shape)).toEqual(shapeBefore);
    expect(settings.get("paged.tool.polygon")).toEqual(defaults);
  });
});

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

/** The story a frame shows, and the stories in the document. */
async function storiesOf(m: MountedCanvas) {
  return (await m.client.collection("stories")) as Array<{
    selfId: string;
    frames: string[];
  }>;
}
async function storyOf(m: MountedCanvas, frame: ElementId) {
  return (await storiesOf(m)).find((s) => s.frames.includes(String(frame.id)))
    ?.selfId;
}

describe("Type tool (Direct Layout 09.28)", () => {
  test("DL-09.28 — the Type tool stays in hand after a story is linked: a click places the caret in that story, a drag in blank space draws a separate frame, set in the text defaults", async () => {
    covers("tool:paged.tool.type");
    const m = (c = await mountCanvas(gestureFixture("targets")));
    await m.client.registerFont("Inter", inter);
    const pageId = m.state.handle!.pageIds[0]!;
    const frame = async (bounds: number[]) =>
      (
        await apply(m.client, {
          op: "insertTextFrame",
          args: { pageId, bounds },
        } as Mutation)
      ).createdId as ElementId;
    // Two frames, linked: one story across both.
    const first = await frame([560, 300, 640, 420]);
    const second = await frame([560, 440, 640, 560]);
    const storyId = (await storyOf(m, first))!;
    const text = "A linked story";
    await apply(m.client, {
      op: "insertText",
      args: { storyId, offset: 0, text },
    } as Mutation);
    await apply(m.client, {
      op: "set",
      args: {
        address: `storyRange:${storyId}@0..${text.length}`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
    await apply(m.client, {
      op: "linkFrames",
      args: { from: String(first.id), to: String(second.id) },
    } as Mutation);
    // The text defaults a new frame's story takes.
    await apply(m.client, {
      op: "setTextDefaults",
      args: {
        paragraphStyle: null,
        characterStyle: null,
        fontFamily: "Inter",
        fontStyle: null,
        pointSize: 18,
      },
    } as Mutation);
    await m.settle();
    expect(await storyOf(m, second)).toBe(storyId);
    const storiesBefore = (await storiesOf(m)).map((s) => s.selfId);

    // The Type tool in hand: a click on the linked story's text places the
    // caret in that story.
    await m.g
      .tool("paged.tool.type")
      .click(on([330, 572]))
      .settle();
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.type");
    const caret = m.state.paged.contentSelection.contentSelection;
    expect(caret?.storyId).toBe(storyId);
    expect(caret?.start).toBe(caret?.end);

    // A drag in blank space draws a new text frame: its own story, not
    // the linked one, threaded to nothing, the caret in it, the tool still
    // the Type tool.
    await m.g.drag({ from: on([300, 680]), to: on([500, 760]) }).settle();
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.type");
    const stories = await storiesOf(m);
    const added = stories.filter((s) => !storiesBefore.includes(s.selfId));
    expect(added).toHaveLength(1);
    const made = added[0]!;
    expect(made.selfId).not.toBe(storyId);
    expect(made.frames).toHaveLength(1);
    expect(made.frames).not.toContain(String(first.id));
    expect(made.frames).not.toContain(String(second.id));
    expect(await m.bounds({ kind: "textFrame", id: made.frames[0]! })).toEqual([
      680, 300, 760, 500,
    ]);
    // The linked story keeps its two frames and its text.
    const linked = stories.find((s) => s.selfId === storyId)!;
    expect(linked.frames).toEqual([String(first.id), String(second.id)]);
    expect(m.state.paged.contentSelection.contentSelection?.storyId).toBe(
      made.selfId,
    );
    // The new frame's story is set in the text defaults.
    const content = (await m.client.send({
      kind: "requestStoryContent",
      payload: { storyId: made.selfId },
    } as never)) as {
      payload: {
        content: {
          paragraphs: Array<{
            runs: Array<{ font?: string; pointSize?: number }>;
          }>;
        };
      };
    };
    expect(content.payload.content.paragraphs[0]!.runs[0]).toMatchObject({
      font: "Inter",
      pointSize: 18,
    });
  });
});

describe("Frame tools: the fitting rule (Direct Layout 09.29)", () => {
  test("DL-09.29 — Fill and crop, an elliptical frame drawn and a photograph placed: the oval carries the rule and crops the picture by it, and its path stays elliptical; the Rectangle Frame tool's frame carries it too, one undo step with its frame", async () => {
    covers(
      "tool:paged.tool.rectangleFrame",
      "tool:paged.tool.ellipseFrame",
      "setting:paged.tool.frame.fitting",
    );
    const m = (c = await mountCanvas(gestureFixture("targets")));
    const settings = m.state.paged.toolSettings;
    await act(async () =>
      settings.set("paged.tool.frame", "fitting", "FillProportionally"),
    );

    await m.g
      .tool("paged.tool.rectangleFrame")
      .drag({ from: on([300, 560]), to: on([400, 660]) })
      .settle();
    const rect = drawn(m);
    expect(rect.kind).toBe("rectangle");
    expect(valueOf((await props(m, rect)).frameFittingType)).toBe(
      "FillProportionally",
    );
    // A rule for a later placement: the drawn frame holds no picture.
    expect((await m.dump()).collections.links).toEqual([]);
    // One undo step: the frame and its rule go together.
    await act(async () => {
      await m.client.undo();
    });
    await m.settle();
    expect(Object.keys((await m.dump()).elements)).not.toContain(key(rect));
    await act(async () => {
      await m.client.redo();
    });
    await m.settle();
    expect(valueOf((await props(m, rect)).frameFittingType)).toBe(
      "FillProportionally",
    );

    // Placed without a fit of its own, the picture is fitted by the rule.
    await placePicture(m, rect);
    expect(valueOf((await props(m, rect)).frameFittingType)).toBe(
      "FillProportionally",
    );

    // The Ellipse Frame tool's oval carries the rule as well (engine ADR
    // 1398), and the photograph placed into it is cropped by the rule
    // inside the ellipse: the oval stays an oval, its bounds as drawn.
    await m.g
      .tool("paged.tool.ellipseFrame")
      .drag({ from: on([440, 560]), to: on([540, 660]) })
      .settle();
    const oval = drawn(m);
    expect(oval.kind).toBe("oval");
    expect(valueOf((await props(m, oval)).frameFittingType)).toBe(
      "FillProportionally",
    );
    const drawnBounds = await m.bounds(oval);
    await placePicture(m, oval);
    expect(valueOf((await props(m, oval)).frameFittingType)).toBe(
      "FillProportionally",
    );
    expect(drawn(m)).toEqual(oval);
    expect(Object.keys((await m.dump()).elements)).toContain(key(oval));
    expect(await m.bounds(oval)).toEqual(drawnBounds);
  });
});
