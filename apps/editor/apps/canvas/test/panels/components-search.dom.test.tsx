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

// Components is unavailable (the brief's 16.03): a release build registers
// no Components panel, and a search for components finds the installed
// tools for each kind of reuse instead. Here, a release build without the
// Draw module: Master pages and Object styles are found, Draw's symbols
// and graphic styles are not, Master pages opens, and the empty component
// preview never mounts.

import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";
import {
  CommandPalette,
  cockpitActionsOf,
  notifyPalette,
} from "@paged-media/shell";

import { BUILT_IN_PANELS } from "../../src/panels/built-in-panels";
import { withoutDevelopmentPanels } from "../../src/panels/development-panels";
import { registerSearchProviders } from "../../src/search/register";
import { REUSE_SEARCH_PROVIDER } from "../../src/search/reuse";
import { mountPanel, unmountAll } from "./harness";

afterEach(() => unmountAll());

const paletteInput = () =>
  document.body.querySelector<HTMLInputElement>("[cmdk-input]");

const shown = () =>
  [...document.body.querySelectorAll<HTMLElement>("[cmdk-item]")]
    .filter((el) => !el.closest("[hidden]"))
    .map((el) => el.getAttribute("data-value") ?? "");

const reuse = (panel: string) => `search:${REUSE_SEARCH_PROVIDER}:${panel}`;

const preview = () =>
  document.body.querySelector("[data-component-library-panel]");

describe("Components: a search fallback while the library is unavailable", () => {
  test("DL-16.03 — a release build without Draw: searching Components finds only the installed destinations, Master pages opens, and the empty component preview never mounts", async () => {
    covers("panel:paged.master-pages");
    const release = withoutDevelopmentPanels(
      { panels: BUILT_IN_PANELS, modes: [], panelRail: [] },
      false,
    ).panels;
    expect(release.some((p) => p.id === "paged.component-library")).toBe(false);
    const h = await mountPanel(CommandPalette, {
      id: "paged.command-palette",
      registries: (r) => {
        for (const p of release) r.panels.register(p);
      },
    });
    await h.act(() => {
      registerSearchProviders(h.registries, () => h.client);
    });
    expect(h.registries.panels.get("paged.component-library")).toBeUndefined();

    await h.act(() => notifyPalette(h.scope, "open"));
    const input = await waitFor(() => {
      const el = paletteInput();
      if (!el) throw new Error("no palette");
      return el;
    });
    act(() => {
      fireEvent.change(input, { target: { value: "Components" } });
    });
    await waitFor(() => {
      if (!shown().includes(reuse("paged.master-pages")))
        throw new Error("no reuse result yet");
    });
    const rows = shown();
    expect(rows).toContain(reuse("paged.master-pages"));
    expect(rows).toContain(reuse("paged.object-styles"));
    expect(rows.some((v) => v.includes("media.paged.draw"))).toBe(false);
    expect(rows.some((v) => v.includes("component-library"))).toBe(false);
    expect(preview()).toBeNull();

    // Master pages opens.
    const row = document.body.querySelector<HTMLElement>(
      `[cmdk-item][data-value="${reuse("paged.master-pages")}"]`,
    )!;
    act(() => {
      fireEvent.click(row);
    });
    await waitFor(() => expect(paletteInput()).toBeNull());
    await h.settle();
    expect(cockpitActionsOf(h.scope).activeTab?.()).toBe("paged.master-pages");
    expect(preview()).toBeNull();
  });
});
