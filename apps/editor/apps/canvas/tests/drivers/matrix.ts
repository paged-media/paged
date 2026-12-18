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

// THE TEST MATRIX of the brief's release gates (§06, "Evaluate with
// designers"): window sizes, browser zoom, languages, forced colours,
// reduced motion, a coarse pointer, two editors on one page and a
// restricted host. Each helper is a small piece of Playwright context
// options; `compose` joins them, and `test.use(...)` applies them to a
// describe:
//
//   test.describe("short split window, German", () => {
//     test.use(compose(viewport("split"), locale("de-AT")));
//     …
//   });
//
// Boot-time choices (the host profile, a URL locale) go into the page's
// query string: `bootSearch({ profile: "restricted" })`, passed to
// `openCanvas(page, { search })`.

import type { Page, PlaywrightTestOptions } from "@playwright/test";

import { openTwoEditors } from "../e2e/harness/two-instances";
import { editorScope, type EditorScope } from "./scope";

/** The context options a matrix cell sets. */
export type ContextOptions = Partial<
  Pick<
    PlaywrightTestOptions,
    | "viewport"
    | "deviceScaleFactor"
    | "locale"
    | "forcedColors"
    | "reducedMotion"
    | "colorScheme"
    | "hasTouch"
    | "isMobile"
  >
>;

/** The window sizes, CSS px at 100 %. `split` is a short window, as when
 *  the browser shares the screen with another window stacked above it. */
export const VIEWPORTS = {
  "1680x1050": { width: 1680, height: 1050 },
  "1440x900": { width: 1440, height: 900 },
  "1366x768": { width: 1366, height: 768 },
  "1280x720": { width: 1280, height: 720 },
  split: { width: 1280, height: 560 },
  "640x400": { width: 640, height: 400 },
} as const;

export type ViewportName = keyof typeof VIEWPORTS;

export function viewport(name: ViewportName): ContextOptions {
  return { viewport: { ...VIEWPORTS[name] } };
}

/**
 * Browser zoom at `percent` in a window of size `window`.
 *
 * Zooming in a browser makes every CSS pixel `percent / 100` device
 * pixels: the layout viewport shrinks by that factor and
 * `devicePixelRatio` grows by it, while the window keeps its size. That
 * is exactly a viewport of `window / zoom` CSS px at a device scale
 * factor of `zoom`, which is what this sets: media queries, `innerWidth`,
 * `devicePixelRatio`, the canvas's backing store and a screenshot (the
 * window's size in device pixels) all read as at real browser zoom. CSS
 * `zoom` on the root would not: it leaves `innerWidth`, the media
 * queries and the device pixel ratio at 100 %.
 */
export function browserZoom(
  percent: number,
  window: ViewportName = "1440x900",
): ContextOptions {
  const zoom = percent / 100;
  const size = VIEWPORTS[window];
  return {
    viewport: {
      width: Math.round(size.width / zoom),
      height: Math.round(size.height / zoom),
    },
    deviceScaleFactor: zoom,
  };
}

/** The languages: English and German (the editor's catalogues), a
 *  right-to-left locale and a script with taller marks (Thai stacks its
 *  vowel and tone marks above and below the line). The editor ships no
 *  catalogue for the last two, so their interface reads English while
 *  the browser's language, number formats and text are theirs. */
export const LOCALES = {
  "en-US": { tag: "en-US", dir: "ltr" },
  "de-AT": { tag: "de-AT", dir: "ltr" },
  rtl: { tag: "ar-EG", dir: "rtl" },
  tall: { tag: "th-TH", dir: "ltr" },
} as const;

export type LocaleName = keyof typeof LOCALES;

/** The browser's language (`navigator.languages`, `Intl`). */
export function locale(name: LocaleName): ContextOptions {
  return { locale: LOCALES[name].tag };
}

/** Windows High Contrast / forced colours. */
export const forcedColors: ContextOptions = { forcedColors: "active" };

/** `prefers-reduced-motion: reduce`. */
export const reducedMotion: ContextOptions = { reducedMotion: "reduce" };

/** A touch screen: `pointer: coarse`, `hover: none`, touch events. */
export const coarsePointer: ContextOptions = { hasTouch: true, isMobile: true };

/** Several cells' options in one (a later one wins a clash). */
export function compose(...parts: ContextOptions[]): ContextOptions {
  return Object.assign({}, ...parts) as ContextOptions;
}

/** The host profiles: the full editor, and a restricted host (the
 *  `template-fill` preset: a filler session, four tools, no menu bar and
 *  no docks). */
export const HOST_PROFILES = {
  full: "full",
  restricted: "template-fill",
  // Release check 4's hosts (the brief's chapter 33): the full workspace
  // less what an account or a key brings, and a filler's full workspace
  // with the publication and the picture editor only.
  anonymous: "embed-anonymous",
  constrained: "template-constrained",
} as const;

export type HostProfile = keyof typeof HOST_PROFILES;

/** The query string a booted editor reads: `?profile=` and `?locale=`
 *  (a URL locale is taken as given, catalogue or not). */
export function bootSearch(
  options: { profile?: HostProfile; locale?: LocaleName } = {},
): string {
  const params = new URLSearchParams();
  if (options.profile && options.profile !== "full") {
    params.set("profile", HOST_PROFILES[options.profile]);
  }
  if (options.locale) params.set("locale", LOCALES[options.locale].tag);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** One cell of the matrix: context options and boot-time choices. */
export interface MatrixCell {
  id: string;
  options: ContextOptions;
  boot?: { profile?: HostProfile; locale?: LocaleName };
}

/** Every cell the brief names, for a spec that runs its path in each. */
export const MATRIX: readonly MatrixCell[] = [
  ...(Object.keys(VIEWPORTS) as ViewportName[]).map((name) => ({
    id: `viewport ${name}`,
    options: viewport(name),
  })),
  { id: "zoom 125%", options: browserZoom(125) },
  { id: "zoom 200%", options: browserZoom(200) },
  ...(Object.keys(LOCALES) as LocaleName[]).map((name) => ({
    id: `locale ${LOCALES[name].tag}`,
    options: locale(name),
  })),
  { id: "forced colors", options: forcedColors },
  { id: "reduced motion", options: reducedMotion },
  { id: "coarse pointer", options: coarsePointer },
  {
    id: "restricted host",
    options: {},
    boot: { profile: "restricted" },
  },
];

/** Two editors on one page (the two-editors embedding demo): a scope for
 *  each, for the drivers. */
export async function twoInstances(
  page: Page,
): Promise<{ left: EditorScope; right: EditorScope }> {
  const two = await openTwoEditors(page);
  return {
    left: editorScope(page, { root: two.root("left") }),
    right: editorScope(page, { root: two.root("right") }),
  };
}
