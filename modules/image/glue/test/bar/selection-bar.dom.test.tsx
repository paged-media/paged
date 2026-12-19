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

// The image's selection and Move bars (Direct Layout 09.48, 09.49) over
// the real engine on the fake editor: the bar's Combine is what a
// selection tool's gesture takes, the Polygonal Lasso's Points and Close
// path follow the clicks, Refine… opens Select and Mask, and the Move bar
// says what moves and by how much, one image undo step, the page frame
// untouched.

import { afterEach, describe, expect, it } from "bun:test";
import { gestures } from "@paged-media/test-kit";
import { cleanup } from "@testing-library/react";

import { selectionCombine } from "../../src/bar/state";
import { bundleOnFake, PANEL_ID, quiesce, spyOn } from "../command-kit";
import { withNodeEngine } from "../node-engine";
import { barGroupsOf, groupsOf, mountBar, T } from "./harness";

afterEach(() => cleanup());

/** The bundle with the image ingested; the engine boots with the DOM
 *  hidden (`node-engine.ts`), then everything runs with it in place. */
const ingested = () =>
  withNodeEngine(async () => {
    const k = await bundleOnFake();
    await k.ingest();
    return k;
  });

const coverage = (k: Awaited<ReturnType<typeof ingested>>) =>
  k.session.state().selection?.coverage ?? 0;

describe("DL-09.48 — Image selection: one combine selector, the polygon's points, Refine", () => {
  it("DL-09.48 — the Target leads the image's bar and every image group is scoped to the image's tools", async () => {
    const k = await ingested();
    const [target] = barGroupsOf(k);
    expect(target).toMatchObject({
      id: "media.paged.image.controlBar.editKind",
      order: 0,
      collapse: "never",
      scope: { editContext: "rasterImage" },
    });
    for (const g of groupsOf(k)) {
      expect(g.order ?? 100).toBeGreaterThan(target!.order!);
      for (const c of g.contexts)
        expect(
          c === "rasterImage" || c.startsWith(`paged.layout.tool:${T}.`),
        ).toBe(true);
    }
    k.dispose();
  });

  it("DL-09.48 — close a five-point polygon from the bar with Subtract chosen, then Refine…", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    // The whole image, replaced.
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [1, 1], to: [199, 99], steps: 4 }).settle();
    const whole = coverage(k);
    expect(whole).toBeGreaterThan(0);

    await g.tool(`${T}.polygonal-lasso`).settle();
    const bar = mountBar(k, "polygonal-lasso");
    expect(
      bar.q('[data-bar-segment="replace"]').getAttribute("aria-pressed"),
    ).toBe("true");
    bar.click('[data-bar-segment="subtract"]');
    expect(selectionCombine(k.session).get()).toBe("subtract");
    expect(bar.text('[data-bar-readout="image.points"]')).toBe("0");
    expect(
      bar
        .q('[data-bar-action="image.closePath"]')
        .hasAttribute("data-unavailable"),
    ).toBe(true);

    // Five points around the left half, no modifier held.
    for (const p of [
      [1, 1],
      [100, 1],
      [100, 50],
      [100, 99],
      [1, 99],
    ] as const)
      await g.click(p).settle();
    expect(bar.text('[data-bar-readout="image.points"]')).toBe("5");
    expect(
      bar
        .q('[data-bar-action="image.closePath"]')
        .hasAttribute("data-unavailable"),
    ).toBe(false);
    bar.click('[data-bar-action="image.closePath"]');
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.points"]')).toBe("0");
    // Subtracted: the right half stays selected.
    expect(coverage(k)).toBeGreaterThan(0);
    expect(coverage(k)).toBeLessThan(whole);
    expect(k.docOps()).toEqual([]);

    // Refine… opens Select and Mask in the image's panel.
    bar.click('[data-bar-action="image.refine"]');
    await quiesce(k.session);
    expect(k.opened).toContain(PANEL_ID);
    expect(k.session.masking().state().refine).not.toBeNull();
    k.dispose();
  });

  it("DL-09.48 — a held modifier still wins over the bar's choice for one gesture", async () => {
    const k = await ingested();
    selectionCombine(k.session).set("subtract");
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.marqueeRect`).settle();
    // Shift adds: on an empty selection the drag selects.
    await g
      .drag({ from: [1, 1], to: [99, 99], steps: 4, mods: ["shift"] })
      .settle();
    expect(coverage(k)).toBeGreaterThan(0);
    k.dispose();
  });
});

describe("DL-09.49 — Pixel movement: what moves and by how much", () => {
  it("DL-09.49 — move the selected pixels right by 12 px and up by 4 px from the bar's readout and field; the page frame never moves", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.marqueeRect`).settle();
    await g.drag({ from: [1, 1], to: [99, 99], steps: 4 }).settle();
    await g.tool(`${T}.move`).settle();
    const bar = mountBar(k, "move");
    expect(bar.text('[data-bar-readout="image.move.target"]')).toBe(
      "Selected pixels",
    );
    // Moving pixels is the engine's GPU kernel: past Node's gate, the
    // call is what is checked (the move itself is image-js's own test).
    const calls = spyOn(k.session, { moveSelection: true });
    const field = (axis: string) =>
      (bar.q(`[data-image-bar-field="move.${axis}"] input`) as HTMLInputElement)
        .value;

    // One pixel is 50 pt: a 600 pt drag right is 12 px, read live.
    await g.drag({ from: [5, 25], to: [605, 25], steps: 6 }).settle();
    expect(field("dx")).toContain("12");
    // Typed: up by four.
    bar.type('[data-image-bar-field="move.dy"]', "-4");
    expect(field("dy")).toContain("-4");
    expect(calls).toEqual(["moveSelection(12,0,0)", "moveSelection(0,-4,0)"]);
    expect(k.docOps()).toEqual([]);

    // Without a selection it is the layer that moves, by name.
    k.session.deselect();
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.move.target"]')).toMatch(
      /^Layer /,
    );
    k.dispose();
  });
});
