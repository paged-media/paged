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

// A panel's focus on return (extensions ADR 348 amendment 4, Direct Layout
// 30.02): `openPanel(id, { focus: { id, query? } })` reaches the schema list
// that holds the row through the editor's list-focus request. The list shows
// the row — in the search the request names, else in its own search unless
// that hides the row — highlights it, scrolls it into view and focuses it,
// once. Over the schema swatch list (richScene: Red, Spot, Fade, …).

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import { requestListFocus } from "@paged-media/shell/state/list-focus";

import { SchemaListDemoPanel } from "../../src/panels/dev/schema-list-demo-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const PANEL = "paged.schema-list-demo";
type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(SchemaListDemoPanel, { id: PANEL, scene: richScene });
const rowsOf = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-list-row]")].map((r) =>
    r.getAttribute("data-list-row"),
  );
const button = (h: H, id: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-list-row="${id}"] [data-list-row-select]`,
  );
const searchOf = (h: H) =>
  h.root.querySelector<HTMLInputElement>("[data-list-search]")!;
const search = (h: H, words: string) =>
  h.act(() => fireEvent.change(searchOf(h), { target: { value: words } }));
const focusRow = (h: H, focus: { id: string; query?: string }) =>
  h.act(() => requestListFocus(h.scope, PANEL, focus));

describe("a list's focus on return (extensions ADR 348 amendment 4)", () => {
  test("the row the search still shows: the search stays, the row is highlighted, scrolled into view and focused, once", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await mount();
    const { red, spot } = h.scene;
    await search(h, "r");
    expect(rowsOf(h)).toContain(red);
    const scrolled = spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      await focusRow(h, { id: red });
      expect(document.activeElement).toBe(button(h, red));
      expect(button(h, red)!.tabIndex).toBe(0);
      expect(scrolled.mock.contexts.at(-1)).toBe(button(h, red));
      expect(searchOf(h).value).toBe("r");
      // Done: moving on does not bring the focus back.
      searchOf(h).focus();
      const calls = scrolled.mock.calls.length;
      await search(h, "");
      expect(rowsOf(h)).toContain(spot);
      expect(document.activeElement).toBe(searchOf(h));
      expect(scrolled.mock.calls.length).toBe(calls);
    } finally {
      scrolled.mockRestore();
    }
  });

  test("a search that hides the row is cleared; a search the request names is the list's", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await mount();
    const { red, spot } = h.scene;
    await search(h, "spot");
    expect(rowsOf(h)).not.toContain(red);
    await focusRow(h, { id: red });
    expect(searchOf(h).value).toBe("");
    expect(rowsOf(h)).toContain(red);
    expect(document.activeElement).toBe(button(h, red));

    await focusRow(h, { id: spot, query: "sp" });
    expect(searchOf(h).value).toBe("sp");
    expect(rowsOf(h)).toEqual([spot]);
    expect(document.activeElement).toBe(button(h, spot));
  });

  test("a request for another panel, or a row the list does not hold, leaves the list as it is", async () => {
    covers("panel:paged.schema-list-demo");
    const h = await mount();
    const { red } = h.scene;
    await search(h, "spot");
    await h.act(() => requestListFocus(h.scope, "another.panel", { id: red }));
    await focusRow(h, { id: "Color/not-a-swatch" });
    expect(searchOf(h).value).toBe("spot");
    expect(document.activeElement).not.toBe(button(h, red));
  });
});
