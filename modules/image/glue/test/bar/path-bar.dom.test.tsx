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

// The image path bar (Direct Layout 09.56) and the image type Target
// (09.57) over the real engine on the fake editor: the image owns the
// paths its pen draws (an image path, never a page path), the bar names
// the path and its points, Convert makes a pixel selection; a type layer
// reads "Image type" ahead of the type tool's options.

import { afterEach, describe, expect, it } from "bun:test";
import { inMemoryToolSettings } from "@paged-media/plugin-sdk";
import { gestures } from "@paged-media/test-kit";
import { cleanup } from "@testing-library/react";

import { bundleOnFake, quiesce } from "../command-kit";
import { withNodeEngine } from "../node-engine";
import { mountBar, T } from "./harness";

afterEach(() => cleanup());

const ingested = () =>
  withNodeEngine(async () => {
    const k = await bundleOnFake({ toolSettings: inMemoryToolSettings() });
    await k.ingest();
    return k;
  });

describe("DL-09.56 — Image path: the image owns the path", () => {
  it("DL-09.56 — draw with the Freeform Pen, switch to Direct Selection and move one point: an image path, no page path, then Convert to a selection", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.freeformPen`).settle();
    let bar = mountBar(k, "freeformPen");
    expect(bar.text('[data-bar-readout="image.path.destination"]')).toBe(
      "Image path",
    );
    expect(bar.text('[data-bar-readout="image.path.name"]')).toBe(
      "New work path",
    );
    expect(
      bar
        .q('[data-bar-action="image.path.convert"]')
        .hasAttribute("data-unavailable"),
    ).toBe(true);
    // A closed loop around the image's middle.
    await g
      .drag({
        from: [20, 20],
        via: [
          [180, 20],
          [180, 80],
          [20, 80],
        ],
        to: [20, 22],
        steps: 6,
      })
      .settle();
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.path.name"]')).toBe("Work Path");
    const points = Number(bar.text('[data-bar-readout="image.path.points"]'));
    expect(points).toBeGreaterThanOrEqual(2);
    cleanup();

    // The same image, another of its path tools.
    await g.tool(`${T}.directSelect`).settle();
    bar = mountBar(k, "directSelect");
    expect(bar.text('[data-bar-readout="image.path.destination"]')).toBe(
      "Image path",
    );
    expect(bar.text('[data-bar-readout="image.path.name"]')).toBe("Work Path");
    expect(bar.text('[data-bar-readout="image.path.points"]')).toBe(
      String(points),
    );
    // Adjust one point: its first anchor, where the drag began.
    const depth = k.session.state().history!.depth;
    await g.drag({ from: [20, 20], to: [30, 30], steps: 4 }).settle();
    await quiesce(k.session);
    expect(k.session.state().history!.depth).toBe(depth + 1);
    expect(k.session.state().history!.undoSteps.at(-1)).toBe("Edit path");
    // No page path: nothing reached the document.
    expect(k.docOps()).toEqual([]);

    bar.click('[data-bar-action="image.path.convert"]');
    await quiesce(k.session);
    expect(k.session.state().selection?.coverage ?? 0).toBeGreaterThan(0);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});

describe("DL-09.57 — Image text: the Target says Image type", () => {
  it("DL-09.57 — a type layer reads Image type, first, ahead of the type tool's options", async () => {
    const k = await ingested();
    const index = await k.session.addTypeLayer(
      { kind: "point", x: 0, y: 1 },
      "Label",
    );
    expect(index).not.toBeNull();
    await quiesce(k.session);
    await gestures(k.toolTarget).tool(`${T}.type`).settle();
    const bar = mountBar(k, "type");
    expect(bar.fields()[0]).toBe("media.paged.image.controlBar.editKind");
    const target = bar.q('[data-image-edit-kind="adjustment"]');
    expect(target.getAttribute("data-image-layer-kind")).toBe("type");
    expect(target.textContent).toBe("Editing: Image type · non-destructive");
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});
