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

// The slide profile (ADR 307): `?solo=paged.slide` is PowerPoint's Normal
// view. The slide at the deck's size, the Slides rail on the left, the
// slide's panels in the right dock; every plugin id it names is one the
// slide bundle's manifest declares (a renamed panel fails here, not in the
// UI), and the palette suggests commands the bundle registers.

import { describe, expect, test } from "bun:test";

import slideBundle from "@paged-media/slide";
import { covers } from "@paged-media/test-kit";

import { profileFromSearch } from "../../../src/profiles/from-url";
import { SOLO_PROFILES } from "../../../src/solo/profiles";

const slide = SOLO_PROFILES["paged.slide"]!;
const manifest = slideBundle.manifest;
const pluginPanels = new Set(manifest.contributes?.panels ?? []);

describe("the slide profile", () => {
  test("?solo=paged.slide boots the slide bundle alone at PowerPoint's 16:9 slide size", () => {
    covers("setting:url.solo");
    const { profile, problems } = profileFromSearch("?solo=paged.slide");
    expect(problems).toEqual([]);
    expect(profile.bundles).toEqual(["media.paged.slide"]);
    expect(profile.documentSizePt).toEqual([960, 540]);
    expect(profile.storageScope).toBe(".solo.media.paged.slide");
    expect(profile.regions["mode-bar"]).toBeNull();
    // Landscape, like every deck.
    expect(slide.documentSizePt[0]).toBeGreaterThan(slide.documentSizePt[1]);
  });

  test("Normal view: the thumbnails on the left, the slide's panels above its notes and Comments on the right", () => {
    const docks = slide.application?.docks;
    if (!docks || docks === "closed") throw new Error("no docks");
    expect(docks.left).toEqual([["media.paged.slide.panel.slides"]]);
    expect(docks.right).toEqual([
      ["media.paged.slide.panel.slide", "media.paged.slide.panel.transition"],
      ["media.paged.slide.panel.notes", "paged.comments"],
    ]);
    // In a window of 1,280 px both stay open: the rail has 54 px, and a dock
    // becomes a drawer when the canvas keeps less than 700 (allocator.ts).
    const { left = 0, right = 0 } = docks.width ?? {};
    expect(left + right + 54 + 700).toBeLessThanOrEqual(1280);
    expect([slide.slots.left]).toEqual([...docks.left![0]!]);
    expect(slide.slots.tabs).toEqual(docks.right!.flat());
    const named = [slide.slots.left, ...(slide.slots.tabs ?? [])].filter((id) =>
      id.startsWith("media.paged.slide."),
    );
    for (const id of named) expect(pluginPanels.has(id), id).toBe(true);
    // No host panel id is a plugin id in disguise.
    for (const id of slide.panelIds)
      expect(id.startsWith("paged."), id).toBe(true);
  });

  test("the rail has text, shapes and the line, and Present stands in the header", () => {
    expect([...slide.toolIds].sort()).toEqual([
      "paged.tool.ellipse",
      "paged.tool.line",
      "paged.tool.polygon",
      "paged.tool.rectangle",
      "paged.tool.type",
    ]);
    const commands = new Set(manifest.contributes?.commands ?? []);
    const { actions = [], exports = [] } = slide.application ?? {};
    expect(actions.map((a) => a.label)).toEqual(["Present"]);
    for (const id of [...actions.map((a) => a.command), ...exports])
      expect(commands.has(id), id).toBe(true);
  });

  test("menus as PowerPoint needs them, its own; no page-layout surfaces", () => {
    expect(slide.application?.menus?.map((m) => m.menu)).toEqual([
      "File",
      "Edit",
      "View",
      "Insert",
      "Format",
      "Arrange",
      "Slide",
      "Slide Show",
      "Window",
      "Help",
    ]);
    for (const gone of [
      "paged.pages",
      "paged.masters",
      "paged.spreads",
      "paged.preflight",
      "paged.separations",
      "paged.stories",
      "paged.layers",
    ])
      expect(slide.panelIds).not.toContain(gone);
  });

  test("the palette offers a new presentation first, then commands the bundle declares", () => {
    const commands = new Set(manifest.contributes?.commands ?? []);
    const [first, open, ...own] = slide.paletteSuggestions;
    expect([first, open]).toEqual(["paged.file.new", "paged.file.openIdml"]);
    expect(own.length).toBeGreaterThan(0);
    for (const id of own) expect(commands.has(id), id).toBe(true);
  });
});
