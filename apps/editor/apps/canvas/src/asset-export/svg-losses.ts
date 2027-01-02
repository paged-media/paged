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

// What an SVG cannot hold as it was drawn (the writer's loss codes), in the
// reader's words.

import type { SvgReport } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.svgLosses", {
  bevel: "A bevel is left out.",
  conic: "A conic gradient becomes one color.",
  dropShadow: "A drop shadow loses its spread and its noise.",
  elliptical: "A gradient feather becomes a circular one or is left out.",
  feather: "A soft edge is left out.",
  innerGlow: "An inner glow is left out.",
  innerShadow: "An inner shadow is left out.",
  invertedMask: "An inverted mask can hide what its artwork does not cover.",
  knockout: "A knockout group becomes an ordinary group.",
  mesh: "A gradient mesh becomes a picture of itself.",
  outerGlow: "An outer glow is left out.",
  outlined: "Some letters become outlines, because their font is not known.",
  satin: "A satin effect is left out.",
  strokeMarks: "The marks of a stroke style become dashes.",
  times: "{text} ({count} times)",
  undecoded: "A picture that cannot be read is left out.",
});

const BY_CODE: Readonly<Record<string, string>> = {
  "effect.bevel": M.bevel,
  "effect.dropShadow": M.dropShadow,
  "effect.feather": M.feather,
  "effect.gradientFeather": M.elliptical,
  "effect.innerGlow": M.innerGlow,
  "effect.innerShadow": M.innerShadow,
  "effect.outerGlow": M.outerGlow,
  "effect.satin": M.satin,
  "gradient.conic": M.conic,
  "group.knockout": M.knockout,
  "image.undecoded": M.undecoded,
  "mask.invert": M.invertedMask,
  "mesh.rasterized": M.mesh,
  "stroke.marks": M.strokeMarks,
  "text.outlined": M.outlined,
};

/** One loss as a sentence, with how often it happened. */
export function svgLossText(loss: SvgReport["losses"][number]): string {
  const known = BY_CODE[loss.code];
  const text = known ? t(known) : (loss.message ?? loss.code);
  return loss.count > 1 ? t(M.times, { text, count: loss.count }) : text;
}
