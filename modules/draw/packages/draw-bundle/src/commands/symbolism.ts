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

// THE SYMBOLISM TOOLS' strokes as the engine's operations (engine ADR 1557):
// the Symbol Sprayer places instances along the line (`spraySymbol`), the
// other six change the instances under it (`brushSymbols`), and the Sprayer
// with Alt takes away what it passes. One drag is one undo step.

import type { ElementId, Mutation } from "@paged-media/plugin-api";

import { SYMBOLISM_OPTIONS, type ToolOptionsReader } from "../tool-options";
import type { ArgsOf } from "./drawing";

export type SymbolismToolKind = keyof typeof SYMBOLISM_OPTIONS;
type Point = [number, number];

const BRUSHES = {
  shifter: "shift",
  scruncher: "scrunch",
  sizer: "size",
  spinner: "spin",
  stainer: "stain",
  screener: "screen",
} satisfies Record<
  Exclude<SymbolismToolKind, "sprayer">,
  ArgsOf<"brushSymbols">["brush"]
>;

/** The options a tool's reader holds now. */
export function symbolismOptionsOf(
  kind: SymbolismToolKind,
  r: ToolOptionsReader,
) {
  const has = (key: string) =>
    SYMBOLISM_OPTIONS[kind].fields.some((f) => f.key === key);
  const num = (key: string, d: number) => (has(key) ? r.number(key) : d);
  const share = (key: string, d: number) => num(key, d) / 255;
  return {
    diameter: r.number("diameter"),
    intensity: r.number("intensity"),
    density: num("density", 5),
    sizeScatter: num("sizeScatter", 0),
    rotationScatter: num("rotationScatter", 0),
    followDrag: has("orientation") && r.select("orientation") === "drag",
    color: [share("red", 255), share("green", 0), share("blue", 0)] as [
      number,
      number,
      number,
    ],
  };
}

export interface SymbolismStroke {
  page: string;
  /** Where the brush was; the same point again is the brush resting. */
  line: Point[];
  /** The selected instances; none: every one of the page. */
  items: ElementId[];
  /** What the Sprayer places. */
  symbol: string | null;
  /** Illustrator's inverse: Alt at the press. */
  alt: boolean;
}

/** What `stroke` asks the engine for; null for a Sprayer without a symbol. */
export function symbolismMutation(
  kind: SymbolismToolKind,
  options: ReturnType<typeof symbolismOptionsOf>,
  { page, line, items, symbol, alt }: SymbolismStroke,
): Mutation | null {
  const { diameter, intensity } = options;
  const stroke = { page, line, items, diameter, intensity };
  if (kind === "sprayer" && alt)
    return { op: "brushSymbols", args: { ...stroke, brush: "remove" } };
  if (kind !== "sprayer") {
    const color = kind === "stainer" ? { color: options.color } : {};
    const brush = BRUSHES[kind];
    return {
      op: "brushSymbols",
      args: { ...stroke, brush, reverse: alt, ...color },
    };
  }
  if (!symbol) return null;
  const { density, sizeScatter, rotationScatter, followDrag } = options;
  const settings = {
    diameter,
    intensity,
    density,
    sizeScatter,
    rotationScatter,
    follow: followDrag,
  };
  return { op: "spraySymbol", args: { page, symbol, line, settings } };
}
