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

// The theme's contrast (editor ADR "High contrast and AA"; UXI-A11Y-012):
// every text token on every surface token it is drawn on meets WCAG 2.2 AA
// (4.5:1) in the dark and light themes, and 7:1 in their high-contrast
// variants; the glyphs, the focus ring and the boundaries that identify a
// control meet 3:1 (4.5:1 in high contrast, where the panels' hairlines do
// too). Computed from theme.css itself (WCAG's relative luminance), so a
// token change that breaks a pair fails here before any page renders.
//
// The Direct Layout roles (the brief, §04; editor ADR 1248 DL-D1) are held
// to the same bars on the surfaces they are drawn on, and to the brief's
// reference values (docs/design/direct-layout/tokens.css) in both themes.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  brandTokens,
  colourChannels,
  parseTokenColour,
} from "../../src/styles/brand";

const css = readFileSync(
  join(import.meta.dir, "..", "..", "src", "styles", "theme.css"),
  "utf8",
);

/** A block's custom properties, by the exact text that opens it. */
function block(head: string): Map<string, string> {
  const at = css.indexOf(head);
  if (at < 0) throw new Error(`no ${head} block in theme.css`);
  const open = css.indexOf("{", at);
  const close = css.indexOf("\n}", open);
  const body = css.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
    out.set(m[1]!, m[2]!.replace(/\s+/g, " ").trim());
  return out;
}

const light = block(":root,");
const dark = new Map([...light, ...block(".dark {")]);
const THEMES = {
  light,
  dark,
  "high-contrast light": new Map([
    ...light,
    ...block('[data-paged-editor][data-contrast="more"]:not(.dark) {'),
  ]),
  "high-contrast dark": new Map([
    ...dark,
    ...block('[data-paged-editor].dark[data-contrast="more"] {'),
  ]),
};

type Rgb = [number, number, number];

function hsl(h: number, s: number, l: number): Rgb {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** A token's colour: hex, `hsl(h s% l%)`, the shadcn channels `h s% l%`,
 *  or `var(--other)`. */
function colour(tokens: Map<string, string>, name: string, depth = 0): Rgb {
  const v = tokens.get(name);
  if (v === undefined || depth > 8) throw new Error(`${name} is not defined`);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) return colour(tokens, ref[1]!, depth + 1);
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m)
    return [0, 2, 4].map((i) => parseInt(m![1]!.slice(i, i + 2), 16)) as Rgb;
  m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) return [...m[1]!].map((c) => parseInt(c + c, 16)) as Rgb;
  m =
    /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(v) ??
    /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(v);
  if (m) return hsl(Number(m[1]), Number(m[2]), Number(m[3]));
  throw new Error(`${name}: cannot read "${v}"`);
}

const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((x) => {
    const v = x / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Text tokens on the surfaces they are drawn on. */
const TEXT: Array<[string, string]> = [
  ["--foreground", "--background"],
  ["--foreground", "--popover"],
  ["--foreground", "--muted"],
  ["--muted-foreground", "--background"],
  ["--muted-foreground", "--popover"],
  ["--muted-foreground", "--muted"],
  ["--muted-foreground", "--accent"],
  ["--pg-fg", "--pg-bg"],
  ["--pg-fg", "--elevated"],
  ["--pg-muted-fg", "--pg-bg"],
  ["--pg-muted-fg", "--pg-muted"],
  ["--pg-muted-fg", "--elevated"],
  ["--pg-muted-fg", "--pg-panel"],
  ["--pg-muted-fg", "--pg-panel-header"],
  ["--pg-muted-fg", "--chrome-panel-bg"],
  ["--pg-muted-fg", "--chrome-rail-bg"],
  ["--chrome-label", "--chrome-panel-bg"],
  ["--chrome-label", "--chrome-rail-bg"],
  ["--chrome-label", "--elevated"],
  ["--chrome-menu-text", "--chrome-panel-bg"],
  ["--primary-foreground", "--primary"],
  ["--pg-primary-fg", "--pg-primary"],
  ["--pg-primary", "--pg-bg"],
  ["--destructive", "--background"],
  ["--destructive-foreground", "--destructive"],
  ["--status-error", "--pg-bg"],
  ["--status-error", "--elevated"],
  ["--status-review", "--pg-bg"],
  ["--status-approved", "--pg-bg"],
  ["--status-info", "--pg-bg"],
  ["--status-draft", "--pg-bg"],
  ["--status-progress", "--pg-bg"],
  // Paper (document content inside a panel): the same in every theme.
  ["--paper-fg", "--paper"],
  ["--paper-selection", "--paper"],
  // The Direct Layout roles: text on the surfaces of the docks and the bar.
  ...(["--pg-text-primary", "--pg-text-secondary"] as const).flatMap((fg) =>
    (
      [
        "--pg-dock-bed",
        "--pg-panel",
        "--pg-panel-header",
        "--pg-bar",
        "--pg-frame",
        "--pg-field",
      ] as const
    ).map((bg): [string, string] => [fg, bg]),
  ),
  ["--pg-link", "--pg-panel"],
  ["--pg-link", "--pg-panel-header"],
  ["--pg-link", "--pg-bar"],
  ["--pg-link", "--pg-field"],
  ["--pg-text-primary", "--pg-selected-ref"],
  ["--pg-selected-ref-fg", "--pg-selected-ref"],
  ["--pg-tool-active-fg", "--pg-tool-active"],
  ["--pg-warning-fg", "--pg-warning-bed"],
  ["--pg-success-fg", "--pg-success-bed"],
];

/** Non-text: glyphs and the focus ring (3:1, AA's 1.4.11); in high
 *  contrast also the boundaries of fields and panels (4.5:1). */
const GLYPHS: Array<[string, string]> = [
  ["--ring", "--background"],
  ["--ring", "--popover"],
  ["--chrome-icon", "--chrome-rail-bg"],
  ["--chrome-icon", "--chrome-panel-bg"],
  ["--chrome-icon-active", "--chrome-slot-active"],
  // The Direct Layout focus ring on every surface it can be drawn on.
  ["--pg-focus", "--pg-dock-bed"],
  ["--pg-focus", "--pg-panel"],
  ["--pg-focus", "--pg-panel-header"],
  ["--pg-focus", "--pg-bar"],
  ["--pg-focus", "--pg-frame"],
  ["--pg-focus", "--pg-field"],
];
/** The boundaries that identify a control — a field's outline, a select, a
 *  checkbox, an outlined button — on every surface a control sits on: 3:1
 *  in every theme (1.4.11; ADR 1231, amendment 2026-11-14), 4.5:1 in high
 *  contrast. */
const CONTROLS: Array<[string, string]> = [
  ["--input", "--background"],
  ["--input", "--popover"],
  ["--input", "--muted"],
  ["--input", "--secondary"],
  ["--pg-control-border", "--pg-bg"],
  ["--pg-control-border", "--pg-muted"],
  ["--pg-control-border", "--elevated"],
  ["--pg-control-border", "--chrome-panel-bg"],
  ["--pg-control-border", "--chrome-rail-bg"],
  // The Direct Layout bar, shelf, panels and their headers hold the same
  // fields.
  ["--pg-control-border", "--pg-bar"],
  ["--pg-control-border", "--pg-frame"],
  ["--pg-control-border", "--pg-panel"],
  ["--pg-control-border", "--pg-panel-header"],
  // A Direct Layout field's outline, on the field and around it.
  ["--pg-field-outline", "--pg-field"],
  ["--pg-field-outline", "--pg-panel"],
  ["--pg-field-outline", "--pg-panel-header"],
  ["--pg-field-outline", "--pg-bar"],
];
/** Hairlines that separate surfaces (decorative in the standard themes,
 *  4.5:1 in high contrast). */
const BOUNDARIES: Array<[string, string]> = [
  ["--border", "--background"],
  ["--paper-rule", "--paper"],
  ["--chrome-divider", "--chrome-panel-bg"],
  ["--chrome-border", "--chrome-panel-bg"],
  // The Direct Layout group perimeter: structural, 4.5:1 in high contrast.
  ["--pg-group-perimeter", "--pg-dock-bed"],
  ["--pg-group-perimeter", "--pg-panel"],
  ["--pg-group-perimeter", "--pg-panel-header"],
  ["--pg-group-perimeter", "--pg-frame"],
];

describe("the theme's contrast", () => {
  for (const [theme, tokens] of Object.entries(THEMES)) {
    const high = theme.startsWith("high");
    test(`${theme}: text ${high ? "7" : "4.5"}:1 on its surfaces`, () => {
      const min = high ? 7 : 4.5;
      const below = TEXT.map(([fg, bg]) => ({
        pair: `${fg} on ${bg}`,
        ratio: Number(
          contrast(colour(tokens, fg), colour(tokens, bg)).toFixed(2),
        ),
      })).filter((r) => r.ratio < min);
      expect(below).toEqual([]);
    });
    test(`${theme}: glyphs, the focus ring and control boundaries ${high ? "4.5" : "3"}:1${high ? ", hairlines 4.5:1" : ""}`, () => {
      const min = high ? 4.5 : 3;
      const pairs = high
        ? [...GLYPHS, ...CONTROLS, ...BOUNDARIES]
        : [...GLYPHS, ...CONTROLS];
      const below = pairs
        .map(([fg, bg]) => ({
          pair: `${fg} on ${bg}`,
          ratio: Number(
            contrast(colour(tokens, fg), colour(tokens, bg)).toFixed(2),
          ),
        }))
        .filter((r) => r.ratio < min);
      expect(below).toEqual([]);
    });
  }

  // A host's brand colour gives the interface its accent (styles/brand.ts):
  // the same pairs at the same bars, whatever the colour.
  const BRANDS = {
    green: "#16a34a",
    "dark green, as channels": "142 72% 29%",
    yellow: "#ffd400",
    red: "#e2001a",
    navy: "#0b1f4d",
    pink: "#ff66cc",
    cyan: "#0ff",
    grey: "#808080",
    black: "#000000",
    white: "#ffffff",
  };
  for (const [theme, tokens] of Object.entries(THEMES))
    test(`${theme}: a host's brand colour reads where the interface draws it`, () => {
      const more = theme.startsWith("high");
      const variant = { dark: theme.endsWith("dark"), more };
      const below: string[] = [];
      for (const [name, value] of Object.entries(BRANDS)) {
        const brand = parseTokenColour(value)!;
        const branded = new Map([
          ...tokens,
          ["--paged-primary", colourChannels(brand)] as const,
          ...Object.entries(brandTokens(brand, variant)),
        ]);
        const check = (pairs: Array<[string, string]>, min: number) => {
          for (const [fg, bg] of pairs) {
            // The host's own fill is its exact colour in high contrast too.
            const bar = bg === "--primary" ? 4.5 : min;
            const ratio = contrast(colour(branded, fg), colour(branded, bg));
            if (ratio < bar)
              below.push(`${name}: ${fg} on ${bg} ${ratio.toFixed(2)}`);
          }
        };
        check(TEXT, more ? 7 : 4.5);
        check(GLYPHS, more ? 4.5 : 3);
        // Hover answers, and the accent on the hovered fill still reads.
        expect(branded.get("--pg-primary-hover")).not.toBe(
          branded.get("--pg-primary"),
        );
        check([["--pg-primary-fg", "--pg-primary-hover"]], 4.5);
      }
      expect(below).toEqual([]);
    });

  test("a filled button and the active tool are the brand's exact colour", () => {
    for (const brand of ["#16a34a", "#ffd400", "#e2001a"])
      for (const dark of [false, true])
        expect(
          brandTokens(parseTokenColour(brand)!, { dark, more: false }),
        ).toMatchObject({
          "--pg-tool-active": brand,
          "--chrome-slot-active": brand,
        });
  });

  test("a colour token is read as hex, as channels and as hsl(); nothing else is a colour", () => {
    const green = [34, 197, 94] as const;
    for (const value of ["#22c55e", "142.09 70.56% 45.29%"])
      expect(parseTokenColour(value)).toEqual([...green]);
    expect(parseTokenColour("hsl(120deg, 100%, 50%)")).toEqual([0, 255, 0]);
    expect(colourChannels(green)).toBe("142.09 70.56% 45.29%");
    for (const value of ["", "green", "var(--brand)", "12px", "1 2 3"])
      expect(parseTokenColour(value)).toBeNull();
  });

  // The secondary text classes are at their least contrast already: faded,
  // the same colour falls below 4.5:1 (3.19:1 at 0.75).
  test("no secondary text is faded below its token", async () => {
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const faded: string[] = [];
    for (const dir of ["apps/canvas/src", "packages/shell/src"])
      for await (const file of new Bun.Glob("**/*.tsx").scan(join(root, dir))) {
        const source = readFileSync(join(root, dir, file), "utf8");
        for (const m of source.matchAll(
          /className="[^"]*\bpg-(?:ui-xs|mono-meta)\b[^"]*"\s+style=\{\{[^}]*\bopacity: 0?\.\d/g,
        ))
          faded.push(`${dir}/${file}: ${m[0]}`);
      }
    expect(faded).toEqual([]);
  });

  test("the Direct Layout roles carry the brief's reference values in both themes", () => {
    const brief = readFileSync(
      join(
        import.meta.dir,
        ..."../../../../docs/design/direct-layout/tokens.css".split("/"),
      ),
      "utf8",
    );
    const briefBlock = (head: string): Map<string, string> => {
      const at = brief.indexOf(head);
      if (at < 0) throw new Error(`no ${head} block in tokens.css`);
      const body = brief.slice(
        brief.indexOf("{", at) + 1,
        brief.indexOf("}", at),
      );
      return new Map(
        [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
          m[1]!,
          m[2]!.trim(),
        ]),
      );
    };
    const briefLight = briefBlock("[data-paged-direct-layout] {");
    const briefDark = new Map([
      ...briefLight,
      ...briefBlock('[data-paged-direct-layout][data-theme="dark"] {'),
    ]);
    /** The brief's role → the token it is mapped to (theme.css). */
    const ROLES: Array<[string, string]> = [
      ["--dl-dock-bed", "--pg-dock-bed"],
      ["--dl-panel", "--pg-panel"],
      ["--dl-header", "--pg-panel-header"],
      ["--dl-bar", "--pg-bar"],
      ["--dl-primary", "--pg-text-primary"],
      ["--dl-secondary", "--pg-text-secondary"],
      ["--dl-field", "--pg-field"],
      ["--dl-outline", "--pg-field-outline"],
      ["--dl-perimeter", "--pg-group-perimeter"],
      ["--dl-focus", "--pg-focus"],
      ["--dl-focus", "--pg-link"],
      ["--dl-selection", "--pg-selected-ref"],
      ["--dl-selection-text", "--pg-selected-ref-fg"],
      ["--dl-active-tool", "--pg-tool-active"],
      ["--dl-active-text", "--pg-tool-active-fg"],
      ["--dl-warning", "--pg-warning-fg"],
      ["--dl-warning-bed", "--pg-warning-bed"],
      ["--dl-success", "--pg-success-fg"],
      ["--dl-success-bed", "--pg-success-bed"],
    ];
    for (const [theme, ours, theirs] of [
      ["light", light, briefLight],
      ["dark", dark, briefDark],
    ] as const) {
      const differ = ROLES.filter(
        ([role, token]) =>
          colour(ours, token).join() !== colour(theirs, role).join(),
      ).map(([role, token]) => `${theme}: ${token} ≠ ${role}`);
      expect(differ).toEqual([]);
    }
    // The interaction accent is the focus role (DL-D1).
    for (const tokens of [light, dark]) {
      // --ring is HSL channels: within rounding of the hex.
      const ring = colour(tokens, "--ring");
      const focus = colour(tokens, "--pg-focus");
      expect(ring.every((c, i) => Math.abs(c - focus[i]!) <= 2)).toBe(true);
      expect(colour(tokens, "--pg-primary")).toEqual(
        colour(tokens, "--pg-focus"),
      );
      expect(colour(tokens, "--chrome-slot-active")).toEqual(
        colour(tokens, "--pg-tool-active"),
      );
      expect(colour(tokens, "--selected-bg")).toEqual(
        colour(tokens, "--pg-selected-ref"),
      );
    }
  });

  test("the high-contrast variants set only tokens the default defines", () => {
    for (const head of [
      '[data-paged-editor][data-contrast="more"]:not(.dark) {',
      '[data-paged-editor].dark[data-contrast="more"] {',
    ]) {
      for (const name of block(head).keys()) expect(light.has(name)).toBe(true);
    }
  });

  test("what the accent fills carries the ink that reads on it", () => {
    // `--pg-selected-ref-fg` is the ink of the tint (`--pg-selected-ref`);
    // on the accent itself it is the accent again in light. A filled
    // control is `--pg-primary` with `--pg-primary-fg`. A picked tool's fill
    // (`--chrome-slot-active`) has its own ink, `--chrome-icon-active`,
    // which follows a brand colour; a surface's colour does not.
    const PAIRS = [
      [
        /background(-color|Color)?: ?"?var\(--pg-(focus|primary)\b/,
        /\bcolor: ?"?var\(--pg-selected-ref-fg\b/,
      ],
      [
        /background(-color|Color)?: ?[^;,]*var\(--chrome-slot-active\b/,
        /\bcolor: ?[^;,]*var\(--elevated\b/,
      ],
    ] as const;
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const sources = new Bun.Glob(
      "{packages,apps}/*/src/**/*.{ts,tsx,css}",
    ).scanSync(root);
    const wrong: string[] = [];
    for (const file of sources)
      for (const [style] of readFileSync(join(root, file), "utf8").matchAll(
        /\{[^{}]*\}/g,
      ))
        if (PAIRS.some(([fill, ink]) => fill.test(style) && ink.test(style)))
          wrong.push(file);
    expect(wrong).toEqual([]);
  });
});
