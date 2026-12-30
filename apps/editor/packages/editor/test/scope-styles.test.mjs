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

// The package's stylesheet on a host's page (scripts/scope-styles.mjs).

import { describe, expect, test } from "bun:test";
import postcss from "postcss";

import {
  GUARD,
  isScoped,
  scopeSelector,
  scopeStyles,
} from "../scripts/scope-styles.mjs";

const built = async (css) =>
  (await postcss([scopeStyles()]).process(css, { from: undefined })).css
    .replace(GUARD.trim(), "")
    .trim();

/** [ids, classes and attributes, elements] of a simple selector. */
const weight = (s) => {
  const bare = s.replace(/:where\([^)]*\)/g, "");
  return [
    (
      bare.match(
        /(\.[\w-]+|\[[^\]]+\]|(?<!:):(?!:|where|is|not|has)[\w-]+)/g,
      ) ?? []
    ).length,
    (bare.match(/(^|[\s>+~])[a-z][\w-]*|::[\w-]+/g) ?? []).length,
  ];
};

describe("the editor's rules on a host's page", () => {
  test("a class or an element rule reaches only what is in the editor", async () => {
    expect(await built(".hidden{display:none}")).toBe(
      "[data-paged-editor] .hidden{display:none}",
    );
    expect(await built("::backdrop, *{--tw-ring:0}")).toBe(
      "[data-paged-editor]::backdrop, [data-paged-editor] *::backdrop, [data-paged-editor], [data-paged-editor] *{--tw-ring:0}",
    );
    for (const s of [".a > button", "button.a:hover", ".x:is(.dark *)"])
      expect(scopeSelector(s).every(isScoped)).toBe(true);
  });

  test("every rule goes up by the same step, so their order stays", () => {
    for (const s of [
      ":where([data-paged-editor]) h1",
      ".hidden",
      ".pg-switch > button",
      "[data-paged-editor] .pg-bar > .x",
    ]) {
      const [classes, elements] = weight(s);
      expect([s, ...weight(scopeSelector(s)[0])]).toEqual([
        s,
        classes + 1,
        elements,
      ]);
    }
  });

  test("the theme's tokens stay on the editor's root, at a weight a host can override", async () => {
    expect(await built(":root, [data-paged-editor]{color-scheme:light}")).toBe(
      "[data-paged-editor]{color-scheme:light}",
    );
    expect(
      scopeSelector('[data-paged-editor].dark[data-contrast="more"]'),
    ).toEqual(['[data-paged-editor].dark[data-contrast="more"]']);
  });

  test("the page's one set of view transitions and keyframes", async () => {
    expect(await built(":root{view-transition-name:none}")).toBe(
      ":root:has([data-paged-editor]){view-transition-name:none}",
    );
    expect(scopeSelector("::view-transition-new(.pg-vt-fade)")).toEqual([
      "::view-transition-new(.pg-vt-fade)",
    ]);
    expect(scopeSelector("::view-transition-group(*)")).toEqual([
      ":root:has([data-paged-editor])::view-transition-group(*)",
    ]);
    expect(
      await built(
        "@keyframes enter{from{opacity:0}} .in{animation:enter 1s;animation-name:enter}",
      ),
    ).toBe(
      "@keyframes pg-enter{from{opacity:0}} [data-paged-editor] .in{animation:pg-enter 1s;animation-name:pg-enter}",
    );
  });

  test("a page written right to left mirrors the editor's rule too", () => {
    expect(scopeSelector('[dir="rtl"] .a > .b')).toEqual([
      '[dir="rtl"] [data-paged-editor] .a > .b',
      '[data-paged-editor] [dir="rtl"] .a > .b',
    ]);
  });

  test("a rule that reaches the host's page is told", () => {
    for (const s of ["button", ".hidden", ":root", "::view-transition"])
      expect([s, isScoped(s)]).toEqual([s, false]);
  });
});
