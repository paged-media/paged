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

// The worker-gesture tools (Rotate, Scale, Shear) and the Page tool,
// driven through the gesture DSL against the editor-shaped fake: the
// gesture channel they speak (begin / update / commit / cancel), the
// click-to-set pivot, the begin-before-resolve races, and the page
// mutations.

import { describe, expect, it, test } from "bun:test";

import type { ElementId } from "@paged-media/client";
import { covers, expectNoCommit, expectOneCommit } from "@paged-media/test-kit";

import { createPageHandler } from "../src/handlers/page-tool";
import { createShearHandler } from "../src/handlers/shear-tool";
import {
  createRotateHandler,
  createScaleHandler,
  createTransformGestureHandler,
  PIVOT_READOUT_LAYER,
} from "../src/handlers/transform-tools";
import { harness, lastPreview, onCanvas, quietWarnings } from "./support";

const FRAME = { kind: "rectangle", id: "r1" } as ElementId;
const OTHER = { kind: "oval", id: "o1" } as ElementId;

type Payload = {
  delta?: number[];
  modifiers?: Record<string, boolean>;
  lane?: string;
  gesture?: { kind: string };
  anchor?: Record<string, unknown>;
  nodes?: unknown[];
};
/** The engine's answer to a gesture on a locked object. */
const refusedAsLocked = (m: { kind: string }) =>
  m.kind === "beginGesture"
    ? ({
        kind: "gestureFailed",
        payload: { error: { kind: "locked" } },
      } as never)
    : undefined;

/** What the readout beside the pointer says now. */
function readoutTexts(fake: ReturnType<typeof harness>["fake"]): string[] {
  let shapes: Array<{ text?: string }> = [];
  for (const e of fake.events as readonly {
    channel: string;
    method?: string;
    key?: string;
    value?: unknown;
  }[])
    if (e.channel === "overlay" && e.key === PIVOT_READOUT_LAYER)
      shapes = e.method === "setOverlayLayer" ? (e.value as typeof shapes) : [];
  return shapes.flatMap((s) => (s.text ? [s.text] : []));
}

/** Release every held reply, and the ones they lead to. */
async function drain(fake: ReturnType<typeof harness>["fake"]): Promise<void> {
  for (let i = 0; i < 10; i++) {
    fake.flushReplies();
    await new Promise((r) => setTimeout(r, 0));
  }
}

const payloads = (fake: ReturnType<typeof harness>["fake"]) =>
  fake
    .gestureMessages()
    .map((m) => ({ message: m.message, ...(m.payload as Payload) }));

describe.each([
  ["rotate", createRotateHandler],
  ["scale", createScaleHandler],
  ["shear", createShearHandler],
] as const)("%s tool", (kind, create) => {
  it(`a drag on a selection begins a ${kind} gesture anchored at the press, streams doc deltas over the SAB lane, commits once @level:gesture`, async () => {
    if (kind === "rotate") covers("tool:paged.tool.rotate");
    if (kind === "scale") covers("tool:paged.tool.scale");
    if (kind === "shear") covers("tool:paged.tool.shear");
    const { fake, g } = harness({
      selection: [FRAME],
      geometry: (id) => ({ id, bounds: [0, 0, 10, 10] }),
    });
    const mark = fake.mark();
    await g
      .tool(create)
      .drag({ from: [200, 200], to: [260, 230], steps: 3, mods: ["shift"] })
      .settle();
    const msgs = payloads(fake);
    expect(msgs[0]).toMatchObject({
      message: "beginGesture",
      nodes: [FRAME],
      gesture: { kind },
      anchor: { pageId: "page-1", pointInPage: [200, 200] },
    });
    expect(msgs[0].anchor).not.toHaveProperty("pivotInPage");
    const updates = msgs.filter((m) => m.message === "updateGesture");
    expect(updates.at(-1)).toMatchObject({
      delta: [60, 30],
      lane: "sab",
      modifiers: { shift: true, alt: false },
    });
    expect(msgs.at(-1)?.message).toBe("commitGesture");
    expectOneCommit(fake, mark);
    // The selection chrome is refreshed from the committed geometry.
    expect(fake.ofChannel("selection").map((e) => e.method)).toContain(
      "setElementGeometry",
    );
  });

  it("ADR 1226: the platform's primary modifier turns snapping off, from the press on @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME] });
    // Cmd on a Mac, Ctrl elsewhere: both, so the host does not matter.
    await g
      .tool(create)
      .drag({ from: [200, 200], to: [260, 230], mods: ["cmd", "ctrl"] })
      .settle();
    const begin = payloads(fake).find((m) => m.message === "beginGesture");
    expect(begin?.modifiers).toMatchObject({ disableSnap: true });
    const updates = payloads(fake).filter((m) => m.message === "updateGesture");
    expect(updates.at(-1)?.modifiers).toMatchObject({ disableSnap: true });
    await g.drag({ from: [200, 200], to: [260, 230] }).settle();
    expect(
      payloads(fake)
        .filter((m) => m.message === "updateGesture")
        .at(-1)?.modifiers,
    ).toMatchObject({ disableSnap: false });
  });

  it("a locked object says so while it is dragged; the release takes it back @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME], reply: refusedAsLocked });
    const restore = quietWarnings();
    try {
      await g
        .tool(create)
        .drag({ from: [200, 200], to: [260, 230], release: false })
        .settle();
      expect(readoutTexts(fake)).toEqual(["Locked"]);
      await g.up().settle();
    } finally {
      restore();
    }
    expect(readoutTexts(fake)).toEqual([]);
    expect(payloads(fake).map((m) => m.message)).not.toContain("commitGesture");
  });

  it("with nothing selected a drag begins nothing @level:gesture", async () => {
    const { fake, g } = harness();
    await g
      .tool(create)
      .drag({ from: [200, 200], to: [260, 230] })
      .settle();
    expect(fake.gestureMessages()).toEqual([]);
  });

  it("INV-2: Escape mid-drag cancels the worker gesture; nothing commits @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME] });
    const mark = fake.mark();
    await g
      .tool(create)
      .drag({ from: [200, 200], to: [260, 230], release: false })
      .settle()
      .cancel()
      .up()
      .settle();
    expectNoCommit(fake, mark);
    expect(payloads(fake).map((m) => m.message)).toContain("cancelGesture");
  });
});

// The handlers began a worker gesture only for a press ON a page (the
// anchor names one); a press on the pasteboard did nothing. InDesign's
// Rotate / Scale / Shear take the drag anywhere. Found by the gesture
// matrix at 25 % (GT-4); the anchor is now named on the selection's page.
test("GT-4: a transform tool drag that starts on the pasteboard still transforms the selection @level:gesture", async () => {
  const { fake, g } = harness({ selection: [FRAME] });
  await g
    .tool(createRotateHandler)
    .drag({ from: [700, 100], to: [760, 160] })
    .settle();
  const msgs = payloads(fake);
  // One gesture: begun on the selection's page with the press in its
  // space, streamed, committed once.
  expect(msgs[0]).toMatchObject({
    message: "beginGesture",
    nodes: [FRAME],
    anchor: { pageId: "page-1", pointInPage: [700, 100] },
  });
  const updates = msgs.filter((m) => m.message === "updateGesture");
  expect(updates.length).toBeGreaterThan(0);
  expect(updates.at(-1)).toMatchObject({ delta: [60, 60] });
  expect(
    msgs.map((m) => m.message).filter((m) => m !== "updateGesture"),
  ).toEqual(["beginGesture", "commitGesture"]);
});

describe("the click-to-set pivot (RFI C-67)", () => {
  it("a click sets the pivot (a diamond marker) and the next drag sends it as pivotInPage @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME] });
    await g
      .tool(() => createTransformGestureHandler("rotate"))
      .click([150, 120])
      .settle();
    expect(lastPreview(fake)).toEqual({
      pageId: "page-1",
      points: [
        [150, 116],
        [154, 120],
        [150, 124],
        [146, 120],
      ],
      close: true,
    });
    // The click's own begin is cancelled, not committed.
    expect(payloads(fake).map((m) => m.message)).toEqual([
      "beginGesture",
      "cancelGesture",
    ]);
    await g.drag({ from: [300, 300], to: [330, 340] }).settle();
    const begins = payloads(fake).filter((m) => m.message === "beginGesture");
    expect(begins[1].anchor).toMatchObject({
      pointInPage: [300, 300],
      pivotInPage: [150, 120],
    });
  });

  it("the pivot is forgotten when the selection changes, and on Escape @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME] });
    await g
      .tool(() => createTransformGestureHandler("scale"))
      .click([150, 120])
      .settle();
    fake.setSelection([OTHER]);
    await g.drag({ from: [300, 300], to: [330, 340] }).settle();
    expect(
      payloads(fake)
        .filter((m) => m.message === "beginGesture")
        .at(-1)?.anchor,
    ).not.toHaveProperty("pivotInPage");
    expect(lastPreview(fake)).toBeNull();
    await g.click([150, 120]).settle().key("Escape").settle();
    expect(lastPreview(fake)).toBeNull();
  });
});

describe("the begin-before-resolve races (replies held)", () => {
  it("a drag released before the begin resolves still commits, with its final delta @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME], replies: "manual" });
    await g
      .tool(createRotateHandler)
      .drag({ from: [200, 200], to: [240, 260] });
    expect(payloads(fake).map((m) => m.message)).toEqual(["beginGesture"]);
    await drain(fake);
    const msgs = payloads(fake);
    expect(msgs.map((m) => m.message)).toEqual([
      "beginGesture",
      "updateGesture",
      "commitGesture",
    ]);
    expect(msgs[1].delta).toEqual([40, 60]);
  });

  it("a click released before the begin resolves cancels the gesture once it lands @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME], replies: "manual" });
    await g.tool(createRotateHandler).click([200, 200]);
    await drain(fake);
    expect(payloads(fake).map((m) => m.message)).toEqual([
      "beginGesture",
      "cancelGesture",
    ]);
  });

  it("a drag right after a click waits until the engine has let the click's gesture go @level:gesture", async () => {
    // The engine holds one gesture at a time (`alreadyActive`).
    let open = false;
    const { fake, g } = harness({
      selection: [FRAME],
      replies: "manual",
      reply: (m) => {
        if (m.kind === "commitGesture" || m.kind === "cancelGesture")
          open = false;
        if (m.kind !== "beginGesture") return undefined;
        if (open)
          return {
            kind: "gestureFailed",
            payload: { error: { kind: "alreadyActive", detail: 1 } },
          } as never;
        open = true;
        return undefined;
      },
    });
    await g
      .tool(createRotateHandler)
      .click([200, 200])
      .drag({ from: [200, 200], to: [240, 260] });
    await drain(fake);
    expect(payloads(fake).map((m) => m.message)).toEqual([
      "beginGesture",
      "cancelGesture",
      "beginGesture",
      "updateGesture",
      "commitGesture",
    ]);
  });

  it("moves before the begin resolves are buffered and flushed as one update @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME], replies: "manual" });
    await g
      .tool(createScaleHandler)
      .drag({ from: [200, 200], to: [230, 210], release: false });
    expect(payloads(fake).map((m) => m.message)).toEqual(["beginGesture"]);
    await drain(fake);
    expect(
      payloads(fake)
        .filter((m) => m.message === "updateGesture")
        .map((m) => m.delta),
    ).toEqual([[30, 10]]);
  });
});

describe("tool switching", () => {
  it("a spring-load suspend keeps the worker gesture; a switch cancels it @level:gesture", async () => {
    const { fake, g } = harness({ selection: [FRAME] });
    const handler = createRotateHandler();
    await g
      .tool(handler)
      .drag({ from: [200, 200], to: [240, 260], release: false })
      .settle();
    handler.onDeactivate("suspend");
    await g.up().settle();
    expect(payloads(fake).at(-1)?.message).toBe("commitGesture");
    const second = createRotateHandler();
    await g
      .tool(second)
      .drag({ from: [200, 200], to: [240, 260], release: false })
      .settle();
    second.onDeactivate("switch");
    await fake.settle();
    expect(payloads(fake).at(-1)?.message).toBe("cancelGesture");
  });
});

describe("Page tool", () => {
  /** The bounds a drag from an edge or a corner of the 612 × 792 pt page
   *  writes. */
  const resizedBy = async (
    from: [number, number],
    to: [number, number],
    options: Parameters<typeof harness>[0] = {},
  ) => {
    const { fake, g } = harness(options);
    const before = lastPreview(fake);
    await g
      .tool(() => onCanvas(createPageHandler()))
      .settle()
      .drag({ from, to })
      .settle();
    expect(before).toBeNull();
    return fake.mutations();
  };

  it("a drag from a corner or an edge resizes the page from there (72 pt floor) @level:gesture", async () => {
    covers("tool:paged.tool.page");
    const resize = (...bounds: number[]) => [
      { op: "resizePage", args: { pageId: "page-1", bounds } },
    ];
    // The corner, by as much as the pointer moved, not to where it is.
    expect(await resizedBy([610, 790], [500, 700])).toEqual(
      resize(0, 0, 702, 502),
    );
    // An edge moves alone; it answers from just outside the page too.
    expect(await resizedBy([614, 300], [514, 350])).toEqual(
      resize(0, 0, 792, 512),
    );
    expect(await resizedBy([300, 792], [300, 900])).toEqual(
      resize(0, 0, 900, 612),
    );
    expect(await resizedBy([0, 400], [-50, 400])).toEqual(
      resize(0, -50, 792, 612),
    );
    expect(await resizedBy([300, 0], [310, 20])).toEqual(
      resize(20, 0, 792, 612),
    );
    expect(await resizedBy([0, 400], [600, 400])).toEqual(
      resize(0, 540, 792, 612),
    );
  });

  it("a drag from inside the page changes nothing; the edges say what they do before the press @level:gesture", async () => {
    expect(await resizedBy([100, 100], [400, 500])).toEqual([]);
    const handler = createPageHandler();
    const { g } = harness();
    await g.tool(handler).settle();
    const at = (x: number, y: number) =>
      handler.cursorAt?.({
        pageId: "page-1",
        pagePoint: [x, y],
        docPoint: [x, y],
      } as never);
    expect(at(300, 300)).toBeUndefined();
    expect(at(612, 300)).toEqual({ kind: "css", token: "ew-resize" });
    expect(at(300, 1)).toEqual({ kind: "css", token: "ns-resize" });
    expect(at(608, 789)).toEqual({ kind: "css", token: "nwse-resize" });
    expect(at(3, 789)).toEqual({ kind: "css", token: "nesw-resize" });
  });

  it("Alt-click on the pasteboard inserts nothing @level:gesture", async () => {
    const { fake, g } = harness();
    await g
      .tool(() => onCanvas(createPageHandler()))
      .click([700, 300], { mods: ["alt"] })
      .settle();
    expect(fake.mutations()).toEqual([]);
  });

  it("Alt+click inserts a page after it; a click arms it and Delete deletes it @level:gesture", async () => {
    const { fake, g } = harness();
    await g
      .tool(createPageHandler)
      .click([100, 100], { mods: ["alt"] })
      .click([50, 50])
      .key("Delete")
      .key("Delete")
      .settle();
    expect(fake.mutations()).toEqual([
      { op: "insertPage", args: { afterPageId: "page-1", masterId: null } },
      { op: "deletePage", args: { pageId: "page-1" } },
    ]);
  });

  it("refusals (the only page) are warned, not thrown; Escape cancels a resize drag @level:gesture", async () => {
    const { fake, g } = harness({
      refuse: (m) => (m.op === "deletePage" ? "the only page" : null),
    });
    const restore = quietWarnings();
    try {
      await g
        .tool(createPageHandler)
        .click([50, 50])
        .key("Backspace")
        .drag({ from: [612, 792], to: [400, 500], release: false })
        .cancel()
        .up()
        .settle();
    } finally {
      restore();
    }
    expect(fake.mutations().map((m) => m.op)).toEqual(["deletePage"]);
  });
});
