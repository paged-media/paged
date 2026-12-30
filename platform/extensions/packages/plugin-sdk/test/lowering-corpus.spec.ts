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

// The lowering kit's corpus (extensions ADR 347): looks, swatches, gradients
// and table cells with the operations they become. The kit exists twice, for a
// plug-in's TypeScript (here) and for a built-in's Rust
// (`dml_native::ops`); both are held to `lowering-corpus.json`.
// `UPDATE_CORPUS=1 bun test` rewrites it.

import { describe, expect, it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";

import type { ElementId, Mutation } from "@paged-media/plugin-api";

import {
  nativeCellPropertyOp,
  nativeCellSpanOp,
  nativeCellTextOp,
  nativeFxOps,
  nativeGradientId,
  nativeGradientMintOps,
  nativeHexBody,
  nativeRowHeightOp,
  nativeSwatchMintOps,
  type NativeFx,
} from "../src/index.js";

const FILE = new URL("./lowering-corpus.json", import.meta.url);

interface FxCase {
  name: string;
  fx: NativeFx;
  target: ElementId;
  /** Whether a gradient swatch is given. */
  gradient: boolean;
  origin: [number, number] | null;
  filled: boolean;
  ops: Mutation[];
}

const color = (hex: string) => `Color/t${nativeHexBody(hex)}`;
const gradientId = (g: NonNullable<NativeFx["gradient"]>) =>
  nativeGradientId("Gradient/t", g);

const LOOKS: Record<string, NativeFx> = {
  empty: {},
  solid: { fill: "#0f0" },
  everything: {
    fill: "#123456",
    gradient: {
      kind: "linear",
      stops: [
        [0, "#4472C4"],
        [33.3, "#abc"],
        [100, "#203864"],
      ],
      angle: -90,
      length: 100,
      start: [30.25, 20],
    },
    stroke: {
      color: "#FFFFFF",
      weight: 4,
      kind: "StrokeStyle/$ID/Dashed",
      dash: [6, 3],
      cap: "RoundEndCap",
      join: "BevelEndJoin",
      miterLimit: 8,
    },
    opacity: 80,
    dropShadow: {
      xOffset: 2,
      yOffset: -3,
      size: 4,
      opacity: 40,
      color: "#000000",
    },
    innerShadow: {
      angle: 135,
      distance: 4,
      size: 2.5,
      opacity: 50,
      color: "#111111",
    },
    outerGlow: { size: 5, opacity: 60, color: "#FFC000" },
    feather: 2.5,
    gradientFeather: {
      gradientType: "Linear",
      angle: -90,
      stops: [
        [0, 100],
        [100, 25],
      ],
    },
    effectStack: [
      { kind: "dropShadow" },
      { kind: "gaussianBlur", radiusPt: 3 },
      { kind: "colorOverlay", blendMode: "Normal", color: "#FF0000" },
      {
        kind: "reflection",
        distancePt: 2,
        sizePct: 50,
        startOpacityPct: 60,
        endOpacityPct: 0,
        blurPt: 1,
        opacityPct: 90,
      },
      { kind: "gradientFeather" },
    ],
  },
  radial: {
    gradient: {
      kind: "radial",
      stops: [
        [12.5, "#abc"],
        [100, "#000000"],
      ],
      length: 40,
      start: [5, 6],
    },
    gradientFeather: { gradientType: "Radial", stops: [[0, 0]] },
    stroke: { color: "#010203", weight: 0.5 },
  },
};

const sw = (selfId: string) => ({
  selfId,
  name: selfId,
  space: "RGB",
  value: [1, 2, 3],
});

function corpus() {
  const looks: FxCase[] = [];
  for (const [look, fx] of Object.entries(LOOKS)) {
    for (const [variant, gradient, origin, filled] of [
      ["page item", true, [100, 200], true],
      ["anchored frame", true, [0, 0], true],
      ["own fill", false, null, true],
      ["line", true, [100, 200], false],
    ] as const) {
      const target: ElementId = { kind: "rectangle", id: "$h:item" };
      const at = origin ? ([...origin] as [number, number]) : null;
      looks.push({
        name: `${look}, ${variant}`,
        fx,
        target,
        gradient,
        origin: at,
        filled,
        ops: nativeFxOps(fx, {
          target,
          color,
          ...(gradient ? { gradient: gradientId } : {}),
          ...(at ? { origin: at } : {}),
          filled,
        }),
      });
    }
  }
  const gradients = [
    LOOKS.everything!.gradient!,
    LOOKS.radial!.gradient!,
    LOOKS.everything!.gradient!,
  ];
  const mint = (known: string[] | null) =>
    nativeGradientMintOps(gradients, {
      prefix: "Gradient/t",
      color,
      name: (n) => `ramp ${n}`,
      known: known && new Set(known),
    });
  const swatches = [sw("Color/a"), sw("Color/b"), sw("Color/a"), sw("Color/c")];
  const mints = [[], ["Color/b"], null].map((known) => ({
    known,
    ops: nativeSwatchMintOps(swatches, { known: known && new Set(known) }),
  }));
  return {
    hex: [" #abc ", "ff8000", "#12345", "#GGGGGG", "", "#FFfFff", "##abc"].map(
      (text) => ({ text, body: nativeHexBody(text) }),
    ),
    looks,
    gradients: {
      specs: gradients,
      mints: [[], [gradientId(gradients[0]!)], null].map((known) => ({
        known,
        ops: mint(known),
      })),
    },
    swatches: { specs: swatches, mints },
    table: {
      story: "$h:f",
      table: "$h:t",
      ops: [
        nativeCellTextOp("$h:f", "$h:t", 2, 1, "Größe"),
        nativeCellPropertyOp("$h:f", "$h:t", 0, 3, "cellFillColor", {
          type: "colorRef",
          value: "Color/a",
        }),
        nativeCellSpanOp("$h:f", "$h:t", 1, 0, 2, 3),
        nativeRowHeightOp("$h:f", "$h:t", 4, 12.5, false),
        nativeRowHeightOp("$h:f", "$h:t", 4, null, true),
      ],
    },
  };
}

describe("[plugin-platform.lowering-kit] the corpus both languages keep", () => {
  it("is what this kit writes", () => {
    const now = JSON.parse(JSON.stringify(corpus()));
    if (process.env.UPDATE_CORPUS)
      writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
    expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(now);
  });
});
