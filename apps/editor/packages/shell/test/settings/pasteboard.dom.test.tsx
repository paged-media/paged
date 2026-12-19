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

// Setting `paged.pasteboard` (state/pasteboard.ts): the tone around the
// pages, as the interface by default, or light, mid grey or dark whatever
// the theme, contrast and density are (the Direct Layout brief, §04).

import { act, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { createEditorScope } from "../../src/state/editor-scope";
import { PASTEBOARD_SETTING } from "../../src/state/pasteboard";
import { setEditorStorage } from "../../src/state/storage";
import { Editor, installSettingsHarness, need, open } from "./settings-harness";

installSettingsHarness();

const KEY = "paged.pasteboard";
const root = () => need("[data-paged-editor]");
const choose = (row: string, value: string) =>
  act(() =>
    need(`[data-setting-row="${row}"] [data-choice="${value}"]`).click(),
  );

function editor() {
  const scope = createEditorScope();
  setEditorStorage(scope, localStorage);
  return scope;
}

describe("setting paged.pasteboard", () => {
  test("follows the interface by default; a tone of its own stays through a change of theme, contrast and density, and a reload", async () => {
    covers("setting:paged.pasteboard");
    const scope = editor();
    const first = render(<Editor scope={scope} />);
    expect(root().getAttribute("data-pasteboard")).toBe("interface");

    await open(scope, { page: "appearance" });
    choose("paged.pasteboard", "medium");
    expect(root().getAttribute("data-pasteboard")).toBe("medium");
    choose("paged.theme", "dark");
    expect(root().classList.contains("dark")).toBe(true);
    expect(root().getAttribute("data-pasteboard")).toBe("medium");
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem(KEY)).toBe("medium");

    first.unmount();
    render(<Editor scope={editor()} />);
    expect(root().getAttribute("data-pasteboard")).toBe("medium");
  });

  test("an unknown stored value is the default", () => {
    covers("setting:paged.pasteboard");
    localStorage.setItem(KEY, "purple");
    expect(PASTEBOARD_SETTING.get(editor())).toBe("interface");
  });

  test("the sheet re-points the pasteboard per tone, and contrast and density leave it alone", () => {
    covers("setting:paged.pasteboard");
    const css = readFileSync(
      new URL("../../src/styles/theme.css", import.meta.url),
      "utf8",
    );
    const rules = [...css.matchAll(/^([^{}]+)\{([^{}]*)\}/gm)]
      .filter(([, , body]) => body!.includes("--canvas-surround:"))
      .map(([, selector]) => selector!.replace(/\/\*[\s\S]*?\*\//g, "").trim());
    for (const tone of ["light", "medium", "dark"])
      expect(rules).toContain(`[data-paged-editor][data-pasteboard="${tone}"]`);
    expect(rules.filter((r) => /data-(contrast|density)/.test(r))).toEqual([]);
  });
});
