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

// A choice made with the pointer in a dropdown gives the keyboard back to the
// text or the canvas (focus/dropdown-return.ts; editor ADR 1262).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { handDropdownsBack } from "../../src/focus/dropdown-return";

let root: HTMLElement;
let release: () => void;
const by = <E extends HTMLElement>(id: string) =>
  document.getElementById(id) as unknown as E;

beforeEach(() => {
  root = document.createElement("div");
  root.innerHTML = `
    <div id="view" tabindex="0" data-canvas-surface="viewport">
      <textarea id="text" data-canvas-surface="text" data-caret-active="true"></textarea>
    </div>
    <input id="field" />
    <select id="pick"><option>a</option><option>b</option></select>
    <div role="dialog"><select id="inner"><option>a</option><option>b</option></select></div>`;
  document.body.append(root);
  release = handDropdownsBack(root);
});
afterEach(() => {
  release();
  root.remove();
});

/** Press the dropdown, then choose from its list. */
async function choose(id: string, key?: string): Promise<string> {
  const select = by<HTMLSelectElement>(id);
  select.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  select.focus();
  if (key)
    select.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 5));
  return document.activeElement?.id ?? "";
}

describe("a dropdown picked from with the pointer", () => {
  test("gives focus back to the text, once more after a second choice", async () => {
    by("text").focus();
    expect(await choose("pick")).toBe("text");
    expect(await choose("pick")).toBe("text");
  });

  test("gives focus back to the canvas when no caret is live", async () => {
    by("text").setAttribute("data-caret-active", "false");
    by("view").focus();
    expect(await choose("pick")).toBe("view");
  });

  test("keeps focus when the user came from a field, chose with the keys, or is in a dialog", async () => {
    by("field").focus();
    expect(await choose("pick")).toBe("pick");
    by("text").focus();
    expect(await choose("pick", "ArrowDown")).toBe("pick");
    by("text").focus();
    expect(await choose("inner")).toBe("inner");
  });

  test("leaves focus where the choice moved it", async () => {
    by("text").focus();
    by("pick").addEventListener("change", () => by("field").focus());
    expect(await choose("pick")).toBe("field");
  });
});
