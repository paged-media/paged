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

// A host's brand colour, as the interface's accent. The interface paints
// with a dozen accent tokens (theme.css: the filled button and the active
// tool, links, the focus ring, the selection's tint, the selection on
// paper); a host sets one, `--paged-primary`, and the others are derived
// from it for the theme in use, light or dark, standard or high contrast.
//
// A surface FILLED with the accent keeps the brand's exact colour, with
// white on it, or black where white cannot be read. The accent as INK (a
// link, the focus ring, an outline) is the brand's hue, darker or lighter
// until it reads on the surfaces it is drawn on: 4.5:1, 7:1 in high
// contrast. test/styles/theme-contrast.test.ts holds the result to the
// same pairs and bars as the editor's own themes.

import {
  contrastRatio,
  hexToRgb,
  hslToRgb,
  rgbToHex,
  rgbToHsl,
  type Rgb,
} from "@paged-media/helpers";

/** The token a host sets its brand with. */
export const BRAND_TOKEN = "--paged-primary";

/** The tokens derived from it. */
export const DERIVED_TOKENS = [
  "--paged-primary-fg",
  "--paged-ring",
  "--pg-primary",
  "--pg-primary-fg",
  "--pg-primary-hover",
  "--pg-primary-soft",
  "--pg-focus",
  "--pg-link",
  "--pg-selected-ref",
  "--pg-selected-ref-fg",
  "--pg-tool-active",
  "--pg-tool-active-fg",
  "--chrome-slot-active",
  "--chrome-icon-active",
  "--paper-selection",
  "--paper-selection-wash",
] as const;
export type DerivedToken = (typeof DERIVED_TOKENS)[number];

/** Which of the theme's four variants the tokens are for. */
export interface ThemeVariant {
  dark: boolean;
  /** High contrast. */
  more: boolean;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** The surface that leaves ink the least contrast (theme.css `--pg-bar`),
 *  the tool rail, and the text that is read on the selection's tint. */
const SURFACES = {
  light: {
    bar: [236, 238, 241],
    rail: [250, 251, 252],
    text: [27, 29, 34],
  },
  dark: {
    bar: [48, 49, 54],
    rail: [36, 37, 41],
    text: [242, 243, 246],
  },
} as const satisfies Record<string, Record<string, Rgb>>;

/** A fill this close to the rail does not show that a tool is picked. */
const FILL_SHOWS = 1.25;

/** A colour token's value: hex, the `H S% L%` channels of the `--paged-*`
 *  tokens, or `hsl()` around them. Null: not one of these. */
export function parseTokenColour(value: string): Rgb | null {
  const hex = hexToRgb(value);
  if (hex) return hex;
  const m =
    /^(?:hsla?\(\s*)?(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*\)?$/i.exec(
      value.trim(),
    );
  if (!m) return null;
  const [h, s, l] = [m[1], m[2], m[3]].map(Number);
  if (![h, s, l].every(Number.isFinite)) return null;
  return hslToRgb({
    h: h!,
    s: Math.min(s!, 100) / 100,
    l: Math.min(l!, 100) / 100,
  });
}

/** A colour as the channels `hsl(var(--token) / <alpha>)` composes with. */
export function colourChannels(c: Rgb): string {
  const { h, s, l } = rgbToHsl(c);
  const n = (v: number) => Number(v.toFixed(2));
  return `${n(h)} ${n(s * 100)}% ${n(l * 100)}%`;
}

/** White where it reads on `fill`, else black (one of the two always
 *  reaches 4.5:1). */
const onFill = (fill: Rgb): Rgb =>
  contrastRatio(WHITE, fill) >= 4.5 ? WHITE : BLACK;

const withLightness = (c: Rgb, l: number, s?: number): Rgb => {
  const hsl = rgbToHsl(c);
  return hslToRgb({
    h: hsl.h,
    s: s ?? hsl.s,
    l: Math.min(1, Math.max(0, l)),
  });
};

/** `c`, darker (`step` below 0) or lighter until `reads` says so. */
function until(c: Rgb, step: number, reads: (c: Rgb) => boolean): Rgb {
  let l = rgbToHsl(c).l;
  let at = c;
  while (!reads(at) && (step < 0 ? l > 0 : l < 1)) {
    l += step;
    at = withLightness(c, l);
  }
  return at;
}

/** The accent tokens of `brand` in one variant of the theme. */
export function brandTokens(
  brand: Rgb,
  { dark, more }: ThemeVariant,
): Record<DerivedToken, string> {
  const on = SURFACES[dark ? "dark" : "light"];
  const text = more ? 7 : 4.5;
  const ink = until(
    brand,
    dark ? 0.01 : -0.01,
    (c) => contrastRatio(c, on.bar) >= text,
  );
  // Further from the surface; a brand already at the end steps back.
  const { l } = rgbToHsl(ink);
  const away = dark ? (l > 0.92 ? -0.1 : 0.08) : l < 0.08 ? 0.14 : -0.08;
  const hover = withLightness(ink, l + away);
  // High contrast marks a picked tool with the ink; so does a brand that
  // would vanish on the rail.
  const fill =
    !more && contrastRatio(brand, on.rail) >= FILL_SHOWS ? brand : ink;
  const { s } = rgbToHsl(brand);
  // The tint keeps the text on it at 7:1, and its own ink above the bar.
  const tint = until(
    withLightness(brand, dark ? 0.33 : 0.96, dark ? Math.min(s, 0.39) : s),
    dark ? -0.01 : 0.01,
    (c) => contrastRatio(on.text, c) >= 7,
  );
  const tintInk = until(
    dark ? withLightness(brand, 0.94) : ink,
    dark ? 0.01 : -0.01,
    (c) => contrastRatio(c, tint) >= text,
  );
  // Paper is white in every theme.
  const paper = until(brand, -0.01, (c) => contrastRatio(c, WHITE) >= text);
  const hex = rgbToHex;
  return {
    "--paged-primary-fg": colourChannels(onFill(brand)),
    "--paged-ring": colourChannels(ink),
    "--pg-primary": hex(ink),
    "--pg-primary-fg": hex(onFill(ink)),
    "--pg-primary-hover": hex(hover),
    "--pg-primary-soft": hex(tint),
    "--pg-focus": hex(ink),
    "--pg-link": hex(ink),
    "--pg-selected-ref": hex(tint),
    "--pg-selected-ref-fg": hex(tintInk),
    "--pg-tool-active": hex(fill),
    "--pg-tool-active-fg": hex(onFill(fill)),
    "--chrome-slot-active": hex(fill),
    "--chrome-icon-active": hex(onFill(fill)),
    "--paper-selection": hex(paper),
    "--paper-selection-wash": `rgba(${paper.join(", ")}, 0.12)`,
  };
}
