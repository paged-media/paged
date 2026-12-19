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

// The adjustment bar (Direct Layout 09.53) over the real engine on the
// fake editor: with a Curves layer active the Target reads Adjustment,
// the bar edits a point of the curve, and Compare, held, hides the layer
// and shows it again on release, the curve unchanged and still editable.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup } from "@testing-library/react";

import { curveOutputAt, curvesOf } from "../../src/bar/adjust-bar";
import { bundleOnFake, quiesce } from "../command-kit";
import { withNodeEngine } from "../node-engine";
import { mountBar } from "./harness";

afterEach(() => cleanup());

const ingested = () =>
  withNodeEngine(async () => {
    const k = await bundleOnFake();
    await k.ingest();
    return k;
  });

describe("DL-09.53 — Adjustment layer: the curve on the bar, Compare held", () => {
  it("DL-09.53 — a channel's output between points is the straight line, the identity without any", () => {
    expect(curveOutputAt([], 128)).toBe(128);
    expect(curveOutputAt([[64, 96]], 32)).toBe(48);
    expect(curveOutputAt([[64, 96]], 64)).toBe(96);
    expect(curvesOf([1, 128, 144, 0, 0, 0])).toEqual([
      [[128, 144]],
      [],
      [],
      [],
    ]);
  });

  it("DL-09.53 — set the midpoint's output to 144 and hold Compare: releasing restores the adjustment and the curve stays editable", async () => {
    const k = await ingested();
    expect(await k.session.addAdjustmentLayerOf("curves")).toBe(true);
    await quiesce(k.session);
    const index = k.session.state().layers.active;
    const layer = () =>
      k.session.state().layers.layers.find((l) => l.index === index)!;
    expect(layer().kind).toBe("adjustment");
    const bar = mountBar(k, null);
    expect(bar.text('[data-image-edit-kind="adjustment"]')).toBe(
      "Editing: Adjustment · non-destructive",
    );
    expect(bar.text('[data-bar-readout="image.curves.layer"]')).toBe(
      layer().name,
    );
    const field = (part: string) =>
      (
        bar.q(
          `[data-image-bar-field="curves.${part}"] input`,
        ) as HTMLInputElement
      ).value;
    expect(field("input")).toBe("128");
    expect(field("output")).toBe("128");

    bar.type('[data-image-bar-field="curves.output"]', "144");
    await quiesce(k.session);
    const curve = () => curvesOf(k.session.layerParams(index)!.values)[0];
    expect(curve()).toContainEqual([128, 144]);
    expect(field("output")).toBe("144");

    // Held: the adjustment is bypassed, not rasterized.
    bar.press('[data-bar-action="image.compare"]');
    await quiesce(k.session);
    expect(layer().visible).toBe(false);
    expect(layer().kind).toBe("adjustment");
    bar.release('[data-bar-action="image.compare"]');
    await quiesce(k.session);
    expect(layer().visible).toBe(true);
    expect(curve()).toContainEqual([128, 144]);

    // Still editable: the red channel takes a point of its own.
    bar.click('[data-bar-segment="1"]');
    bar.type('[data-image-bar-field="curves.output"]', "100");
    await quiesce(k.session);
    expect(curvesOf(k.session.layerParams(index)!.values)[1]).toContainEqual([
      128, 100,
    ]);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });

  it("DL-09.53 — on a pixel layer the curve's fields say why they wait", async () => {
    const k = await ingested();
    const bar = mountBar(k, null);
    expect(bar.text('[data-bar-readout="image.curves.layer"]')).toBe(
      "Select a Curves layer",
    );
    expect(
      bar
        .q('[data-bar-action="image.compare"]')
        .hasAttribute("data-unavailable"),
    ).toBe(true);
    k.dispose();
  });
});
