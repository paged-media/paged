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

// Developer panels and panels without an engine behind them are registered
// only in a development build's page entry (editor ADR 207, amendment of
// 2026-12-17; ADR 1248, DL-D6 and its E6 row). They were hidden from the
// Window menu alone, so the command palette, `openPanel` and a restored
// layout still reached them; a production editor no longer registers them,
// and its modes and panel rail no longer name them.

import { describe, expect, test } from "bun:test";

import { DEVELOPMENT_PANELS } from "../../../src/app/build-flags";
import { COCKPIT_MODES, PANEL_RAIL } from "../../../src/app/cockpit-modes";
import { BUILT_IN_PANELS } from "../../../src/panels/built-in-panels";
import {
  isDevelopmentPanel,
  registersDevelopmentPanels,
  withoutDevelopmentPanels,
} from "../../../src/panels/development-panels";

const SOURCE = {
  panels: BUILT_IN_PANELS,
  modes: COCKPIT_MODES,
  panelRail: PANEL_RAIL,
};

describe("development panels", () => {
  test("the developer panels and the unbacked ones are exactly these", () => {
    expect(BUILT_IN_PANELS.filter((p) => p.devOnly).map((p) => p.id)).toEqual([
      "paged.data-source",
      "paged.data-grid",
      "paged.schema-list-demo",
      "paged.schema-tree-demo",
      "paged.repl",
    ]);
    expect(BUILT_IN_PANELS.filter((p) => p.unbacked).map((p) => p.id)).toEqual([
      "paged.component-library",
      "paged.export-tagging",
    ]);
  });

  test("a production editor registers none of them", () => {
    const built = withoutDevelopmentPanels(SOURCE, false);
    expect(built.panels.filter(isDevelopmentPanel)).toEqual([]);
    expect(built.panels.length).toBe(BUILT_IN_PANELS.length - 7);
    const ids = new Set(built.panels.map((p) => p.id));
    expect(ids.has("paged.repl")).toBe(false);
    expect(ids.has("paged.export-tagging")).toBe(false);
    // Story status is backed by the engine now (ADR 207, 2026-12-18).
    expect(ids.has("paged.story-inspector")).toBe(true);
    // Every other built-in panel is still there.
    for (const p of BUILT_IN_PANELS)
      if (!isDevelopmentPanel(p)) expect(ids.has(p.id)).toBe(true);
  });

  test("no mode slot and no rail launcher names a panel it did not register", () => {
    const built = withoutDevelopmentPanels(SOURCE, false);
    const ids = new Set(built.panels.map((p) => p.id));
    // Plugin panels (`media.*`) come from their bundles, not from here.
    const host = (id: string) => !id.startsWith("media.");
    for (const mode of built.modes) {
      const s = mode.slots;
      if (!s) continue;
      const named = [
        s.left,
        ...(s.tabs ?? []),
        ...(s.inspector ? [s.inspector] : []),
        ...(s.canvas?.startsWith("panel:") ? [s.canvas.slice(6)] : []),
      ].filter(host);
      for (const id of named)
        expect({ mode: mode.id, id, ok: ids.has(id) }).toEqual({
          mode: mode.id,
          id,
          ok: true,
        });
    }
    for (const r of built.panelRail.filter((r) => host(r.panelId)))
      expect(ids.has(r.panelId)).toBe(true);
    const content = built.modes.find((m) => m.id === "content")!;
    expect(content.slots?.tabs).toEqual([
      "paged.character",
      "paged.paragraph",
      "paged.story-inspector",
    ]);
    // The mode keeps its live title (a getter that follows the locale).
    expect(content.title).toBe(
      COCKPIT_MODES.find((m) => m.id === "content")!.title,
    );
    // The source list is untouched.
    expect(
      COCKPIT_MODES.find((m) => m.id === "content")!.slots?.tabs,
    ).toContain("paged.story-inspector");
  });

  test("a development build's page entry keeps them; an embedded editor never does", () => {
    const kept = withoutDevelopmentPanels(SOURCE, true);
    expect(kept.panels.length).toBe(BUILT_IN_PANELS.length);
    expect(registersDevelopmentPanels(false)).toBe(false);
    // The test runtime is a development build.
    expect(DEVELOPMENT_PANELS).toBe(true);
    expect(registersDevelopmentPanels(true)).toBe(true);
  });
});
