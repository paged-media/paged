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

// The Perspective Crop bar (Direct Layout 09.50) over the tool's own
// machine on the fake editor: the corners, the upright size in image px
// and its ratio follow the quad as it is drawn and a corner is moved;
// Cancel clears it and leaves the image's size and the frame alone;
// Apply hands the quad to the crop.

import { afterEach, describe, expect, it } from "bun:test";
import { gestures } from "@paged-media/test-kit";
import { cleanup } from "@testing-library/react";

import { ratioText } from "../../src/bar/crop-bar";
import { bundleOnFake, imageShape, quiesce, spyOn } from "../command-kit";
import { withNodeEngine } from "../node-engine";
import { mountBar, T } from "./harness";

afterEach(() => cleanup());

const ingested = () =>
  withNodeEngine(async () => {
    const k = await bundleOnFake();
    await k.ingest();
    return k;
  });

describe("DL-09.50 — Perspective crop: corners, the upright size, ✓ and ✗", () => {
  it("DL-09.50 — the ratio reads as small whole numbers where it has them", () => {
    expect(ratioText(960, 1280)).toBe("3∶4");
    expect(ratioText(4, 2)).toBe("2∶1");
    expect(ratioText(1001, 1000)).toBe("1.00∶1");
  });

  it("DL-09.50 — move the fourth corner and cancel: the image's pixel size and the frame are unchanged", async () => {
    const k = await ingested();
    const before = imageShape(k.session);
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.perspectiveCrop`).settle();
    const bar = mountBar(k, "perspectiveCrop");
    expect(bar.text('[data-bar-readout="image.crop.corners"]')).toBe(
      "Drag over the image",
    );
    expect(
      bar
        .q('[data-bar-action="image.crop.cancel"]')
        .hasAttribute("data-unavailable"),
    ).toBe(true);

    // The whole 4 × 2 px image (50 pt a pixel).
    await g.drag({ from: [0, 0], to: [200, 100], steps: 4 }).settle();
    expect(bar.text('[data-bar-readout="image.crop.corners"]')).toBe(
      "4 points",
    );
    expect(bar.text('[data-bar-readout="image.crop.width"]')).toBe("4 px");
    expect(bar.text('[data-bar-readout="image.crop.height"]')).toBe("2 px");
    expect(bar.text('[data-bar-readout="image.crop.ratio"]')).toBe("2∶1");

    // The fourth corner (bottom left) pulled in by two pixels.
    await g.drag({ from: [0, 100], to: [100, 100], steps: 4 }).settle();
    expect(bar.text('[data-bar-readout="image.crop.width"]')).toBe("3 px");

    bar.click('[data-bar-action="image.crop.cancel"]');
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.crop.corners"]')).toBe(
      "Drag over the image",
    );
    expect(bar.text('[data-bar-readout="image.crop.width"]')).toBe("–");
    expect(imageShape(k.session)).toEqual(before);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });

  it("DL-09.50 — Apply hands the quad and its upright size to the crop, as Enter does", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.perspectiveCrop`).settle();
    const bar = mountBar(k, "perspectiveCrop");
    await g.drag({ from: [0, 0], to: [200, 100], steps: 4 }).settle();
    // The crop's resample is the engine's GPU warp: past Node's gate, the
    // call is what is checked.
    const calls = spyOn(k.session, { commitPerspectiveCrop: true });
    bar.click('[data-bar-action="image.crop.apply"]');
    await quiesce(k.session);
    expect(calls).toEqual([
      "commitPerspectiveCrop([[0,0],[4,0],[4,2],[0,2]],4,2)",
    ]);
    expect(bar.text('[data-bar-readout="image.crop.corners"]')).toBe(
      "Drag over the image",
    );
    k.dispose();
  });
});
