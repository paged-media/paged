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

// One rule for the size of a pointer target (editor ADR 294, amendment of
// 2026-12-19): a coarse primary pointer makes the full editor's controls
// touch-sized, not only a fill shape's, through `data-touch` on the root,
// which re-points `--target` (styles/theme.css). The sizes as laid out are
// the matrix's to check (tests/e2e/direct-layout/matrix).

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TOUCH_TARGET_PX } from "@paged-media/shell";

import {
  mountStandardEditor,
  type StandardEditor,
} from "./support/standard-editor";

let editor: StandardEditor | null = null;
const realMatchMedia = window.matchMedia;
afterEach(() => {
  editor?.dispose();
  editor = null;
  window.matchMedia = realMatchMedia;
});

/** A device whose primary pointer is a finger, or a mouse. */
function pointer(kind: "coarse" | "fine") {
  window.matchMedia = ((query: string) => ({
    matches: query === `(pointer: ${kind})`,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

describe.each(["coarse", "fine"] as const)("a %s pointer", (kind) => {
  test.each([true, false])(
    "in the full editor (Direct Layout: %p)",
    async (directLayout) => {
      pointer(kind);
      editor = await mountStandardEditor({ bundles: [], directLayout });
      const root = editor.container.querySelector("[data-paged-editor]")!;
      expect(root.hasAttribute("data-touch")).toBe(kind === "coarse");
      // Zoom buttons over the canvas are the fill shapes' alone.
      expect(root.querySelector("[data-touch-zoom]")).toBeNull();
    },
    60_000,
  );
});

test("the touch target of the style sheets is the one the components count with", () => {
  const css = readFileSync(
    new URL("../../../../packages/shell/src/styles/theme.css", import.meta.url),
    "utf8",
  );
  const touch = /\[data-touch\] \{\s*--target: (\d+)px;/.exec(css);
  expect(Number(touch?.[1])).toBe(TOUCH_TARGET_PX);
  // The brief's 28 to 32 px in dense areas (§06).
  expect(/--target: 28px;/.test(css)).toBe(true);
});
