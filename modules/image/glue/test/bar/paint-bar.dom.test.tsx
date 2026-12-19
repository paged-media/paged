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

// The painting bars (Direct Layout 09.51, 09.52, 09.54, 09.55) over the
// real engine on the fake editor: the Target leads, a preset sets the tip
// and paints nothing, a mask target turns the paint into Reveal or
// Conceal and a gray level, the clone source is named with its offset and
// Aligned (and, with none, how to set one), and each toning or detail
// tool shows its own fields only.

import { afterEach, describe, expect, it } from "bun:test";
import { gestures } from "@paged-media/test-kit";
import { cleanup } from "@testing-library/react";

import { bundleOnFake, imageShape, quiesce } from "../command-kit";
import { withNodeEngine } from "../node-engine";
import { mountBar, T } from "./harness";

afterEach(() => cleanup());

const ingested = () =>
  withNodeEngine(async () => {
    const k = await bundleOnFake();
    await k.ingest();
    return k;
  });

const TARGET = '[data-bar-field="media.paged.image.controlBar.editKind"]';

describe("DL-09.51 — Raster brush preset: the Target first, a preset sets the tip", () => {
  it("DL-09.51 — the Target leads the brush's bar; choosing a preset changes the tip, not the pixels", async () => {
    const k = await ingested();
    await gestures(k.toolTarget).tool(`${T}.brush`).settle();
    const bar = mountBar(k, "brush");
    expect(bar.fields()[0]).toBe("media.paged.image.controlBar.editKind");
    expect(bar.text('[data-image-edit-kind="pixels"]')).toBe("Editing: Pixels");

    const presets = k.session.state().brushPresets;
    const active = k.session.state().brushPresetActive;
    const hard = presets.find(
      (p) => p.id !== active && /^Hard Round/.test(p.name),
    )!;
    const before = imageShape(k.session);
    const chosen = () =>
      (bar.q('[data-image-bar-field="preset"] select') as HTMLSelectElement)
        .value;
    expect(chosen()).toBe(active ?? "");
    bar.choose('[data-image-bar-field="preset"]', hard.id);
    await quiesce(k.session);
    expect(k.session.state().brushPresetActive).toBe(hard.id);
    expect(chosen()).toBe(hard.id);
    expect(k.session.state().brush.hardness).toBe(hard.params.hardness);
    expect(imageShape(k.session)).toEqual(before);
    expect(k.docOps()).toEqual([]);

    // A setting moved: the brush is no longer the preset.
    k.session.setBrushParams({ opacity: 0.5 });
    await quiesce(k.session);
    expect(chosen()).toBe("");
    k.dispose();
  });
});

describe("DL-09.52 — Layer mask brush: Reveal or Conceal, in gray", () => {
  it("DL-09.52 — on the mask the brush's paint is Reveal (white) or Conceal (black), its gray level shown; the target switches back to pixels", async () => {
    const k = await ingested();
    expect(
      await k.session.addLayerMask(k.session.state().layers.active, true),
    ).toBe(true);
    await quiesce(k.session);
    await gestures(k.toolTarget).tool(`${T}.brush`).settle();
    const bar = mountBar(k, "brush");
    // Painting pixels: the effect waits for the mask.
    bar.click(`${TARGET} [data-bar-segment="pixels"]`);
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.mask.effect"]')).toBe("Pixels");

    bar.click(`${TARGET} [data-bar-segment="mask"]`);
    await quiesce(k.session);
    expect(k.session.state().layers.editTarget).toBe("mask");
    expect(bar.text('[data-image-edit-kind="mask"]')).toContain("Mask");

    bar.click('[data-bar-segment="conceal"]');
    expect(k.session.state().colors.fg).toEqual([0, 0, 0, 1]);
    expect(bar.text('[data-bar-readout="image.mask.gray"]')).toBe("#000000");
    bar.click('[data-bar-segment="reveal"]');
    expect(bar.text('[data-bar-readout="image.mask.gray"]')).toBe("#FFFFFF");
    // A colour is a gray level on a mask.
    k.session.setForeground([0.5, 0.5, 0.5, 1]);
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.mask.gray"]')).toBe(
      "Partly (#808080)",
    );

    bar.click(`${TARGET} [data-bar-segment="pixels"]`);
    await quiesce(k.session);
    expect(k.session.state().layers.editTarget).toBe("pixels");
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });
});

describe("DL-09.54 — Clone source: named, with its offset and Aligned", () => {
  it("DL-09.54 — with no source the bar says how to set one; set, it names the sample, the carried offset and Aligned", async () => {
    const k = await ingested();
    await gestures(k.toolTarget).tool(`${T}.clone`).settle();
    const bar = mountBar(k, "clone");
    expect(bar.text('[data-bar-readout="image.clone.noSource"]')).toBe(
      "Alt-click to set a source",
    );
    bar.click('[data-bar-action="image.clone.setSource"]');
    expect(k.session.state().retouch.cloneSource.armed).toBe(true);

    k.session.setCloneSource([1, 1]);
    await quiesce(k.session);
    expect(bar.has('[data-bar-readout="image.clone.noSource"]')).toBe(false);
    expect(bar.text('[data-image-bar-field="clone.source"] select')).toContain(
      "Sample 1",
    );
    expect(bar.text('[data-bar-readout="image.clone.offset"]')).toBe(
      "At the first dab",
    );
    // An Aligned stroke carries its offset (the engine's source − target)
    // to the next: the bar shows it as target − source.
    k.session.afterStroke([-24, 8]);
    k.session.setCloneAligned(true);
    await quiesce(k.session);
    expect(bar.text('[data-bar-readout="image.clone.offset"]')).toBe(
      "24 × -8 px",
    );
    expect(bar.q('[data-bar-segment="on"]').getAttribute("aria-pressed")).toBe(
      "true",
    );
    bar.click('[data-bar-segment="off"]');
    expect(k.session.state().cloneSource?.aligned).toBe(false);
    k.dispose();
  });
});

describe("DL-09.55 — Retouching: each tool its own name and fields", () => {
  it("DL-09.55 — Dodge, then Burn, then Blur: the action is named and Blur shows its strength, never exposure", async () => {
    const k = await ingested();
    const g = gestures(k.toolTarget);
    await g.tool(`${T}.dodge`).settle();
    let bar = mountBar(k, "dodge");
    expect(bar.text('[data-bar-readout="image.tone.action"]')).toBe("Lighten");
    expect(bar.has('[data-bar-segments="image.tone.range"]')).toBe(true);
    expect(bar.has('[data-image-bar-field="tone.exposure"]')).toBe(true);
    expect(bar.has('[data-image-bar-field="tone.strength"]')).toBe(false);
    bar.click('[data-bar-segment="highlights"]');
    bar.type('[data-image-bar-field="tone.exposure"]', "15");
    expect(k.session.state().tone).toMatchObject({
      range: "highlights",
      exposure: 0.15,
    });
    cleanup();

    await g.tool(`${T}.burn`).settle();
    bar = mountBar(k, "burn");
    expect(bar.text('[data-bar-readout="image.tone.action"]')).toBe("Darken");
    cleanup();

    await g.tool(`${T}.blur`).settle();
    bar = mountBar(k, "blur");
    expect(bar.text('[data-bar-readout="image.tone.action"]')).toBe("Soften");
    expect(bar.has('[data-image-bar-field="tone.exposure"]')).toBe(false);
    expect(bar.has('[data-bar-segments="image.tone.range"]')).toBe(false);
    bar.type('[data-image-bar-field="tone.strength"]', "30");
    expect(k.session.state().brush.flow).toBeCloseTo(0.3);
    cleanup();

    await g.tool(`${T}.sponge`).settle();
    bar = mountBar(k, "sponge");
    expect(bar.text('[data-bar-readout="image.tone.action"]')).toBe(
      "Saturation",
    );
    bar.click('[data-bar-segment="saturate"]');
    expect(k.session.state().tone.saturate).toBe(true);
    k.dispose();
  });
});
