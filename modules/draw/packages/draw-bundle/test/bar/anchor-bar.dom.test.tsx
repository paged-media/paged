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

// DIRECT LAYOUT 09.38 — the anchor-editing bar, against the engine: the
// anchor is identified before anything changes, Convert turns the fourth
// corner into a smooth point in one undo step, and the undo brings its
// former tangents back with the other eight anchors untouched.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { PathAnchorsResult } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { isSmoothAnchor } from "@paged-media/vector-geometry";

import { drawBundle } from "../../src";
import { pathItem } from "../fixtures/build-idml";
import { openHost } from "../headless/host";
import {
  drive,
  panelDocument,
  poly,
  settle,
  teardownPanels,
} from "../panels/harness";
import { mountBar } from "./bar-harness";

const FOLD = poly("fold");
/** Nine corners, no handles. */
const CORNERS: [number, number][] = [
  [100, 100],
  [150, 90],
  [200, 100],
  [210, 150],
  [200, 200],
  [150, 210],
  [100, 200],
  [90, 150],
  [95, 120],
];

const triples = (r: PathAnchorsResult | null) =>
  (r?.anchors ?? []).map((a) => ({
    anchor: [a.anchor[0], a.anchor[1]] as [number, number],
    left: [a.left[0], a.left[1]] as [number, number],
    right: [a.right[0], a.right[1]] as [number, number],
  }));

describe("DL-09.38 — Anchor editing: the anchor first, then the edit", () => {
  let h: HeadlessHost;

  beforeAll(async () => {
    h = await openHost();
    await h.load(
      panelDocument(
        pathItem(
          "Polygon",
          "fold",
          "90 90 210 210",
          false,
          CORNERS.map((a) => ({ a })),
        ),
      ),
    );
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  // `teardownPanels` clears the selection after each test: the next one
  // starts from nothing selected, and its own selection from anchor 1.
  afterEach(() => teardownPanels(h));

  it("DL-09.38 — Convert the fourth corner to smooth, then undo: its tangents return and the other eight anchors are unchanged", async () => {
    const bar = await mountBar(h, "vectorGraphic");
    await drive(() => h.host.selection.set([FOLD]), bar.work);
    await settle();
    expect(bar.text()).toContain("1 of 9");

    // Choose the fourth anchor from the keyboard's buttons; nothing changes.
    const before = triples(await h.host.document.pathAnchors(FOLD));
    for (let i = 0; i < 3; i++) await bar.click('[data-bar-step="next"]');
    expect(bar.get('[data-bar-readout="anchor"]').textContent).toBe("4 of 9");
    expect(bar.get('[data-bar-readout="anchor.point"]').textContent).toBe(
      "Corner",
    );
    expect(bar.get('[data-bar-readout="anchor.handles"]').textContent).toBe(
      "None",
    );
    expect(triples(await h.host.document.pathAnchors(FOLD))).toEqual(before);

    // Convert: one step, the fourth anchor smooth, the rest as they were.
    await bar.click('[data-bar-action="anchor.convert"]');
    await settle();
    const after = triples(await h.host.document.pathAnchors(FOLD));
    expect(after).toHaveLength(9);
    expect(isSmoothAnchor(after[3]!)).toBe(true);
    for (let i = 0; i < 9; i++)
      if (i !== 3) expect(after[i]).toEqual(before[i]!);
    expect(bar.get('[data-bar-readout="anchor.point"]').textContent).toBe(
      "Smooth",
    );
    expect(bar.get('[data-bar-readout="anchor.handles"]').textContent).toBe(
      "Joined",
    );

    // One undo: the former tangents (none) are back, all nine as before.
    await drive(() => h.host.document.undo(), bar.work);
    await settle();
    expect(triples(await h.host.document.pathAnchors(FOLD))).toEqual(before);
    expect(bar.get('[data-bar-readout="anchor"]').textContent).toBe("4 of 9");
    expect(bar.get('[data-bar-readout="anchor.point"]').textContent).toBe(
      "Corner",
    );
  });

  it("DL-09.38 — Add splits the segment after the chosen anchor and Delete removes only it, one step each", async () => {
    const bar = await mountBar(h, "vectorGraphic");
    await drive(() => h.host.selection.set([FOLD]), bar.work);
    await settle();
    const before = triples(await h.host.document.pathAnchors(FOLD));
    await bar.click('[data-bar-step="next"]');
    await bar.click('[data-bar-action="anchor.add"]');
    await settle();
    const added = triples(await h.host.document.pathAnchors(FOLD));
    expect(added).toHaveLength(10);
    // The new anchor sits between the second and the third, and is chosen.
    expect(added[2]!.anchor[0]).toBeCloseTo(175, 3);
    expect(added[2]!.anchor[1]).toBeCloseTo(95, 3);
    expect(bar.get('[data-bar-readout="anchor"]').textContent).toBe("3 of 10");
    await bar.click('[data-bar-action="anchor.delete"]');
    await settle();
    expect(triples(await h.host.document.pathAnchors(FOLD))).toEqual(before);
    await drive(() => h.host.document.undo(), bar.work);
    await drive(() => h.host.document.undo(), bar.work);
    expect(triples(await h.host.document.pathAnchors(FOLD))).toEqual(before);
  });
});
