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

// The presets against the solo profiles they stand for: resolving
// `solo:<name>` must yield exactly the bundle, panels, tools, menus, rail,
// mode, size and storage scope that `main.tsx` builds from the
// `SoloProfile` today (ADR 213), or the solo journeys would change when the
// app starts applying profiles.

import { describe, expect, test } from "bun:test";

import {
  ALWAYS_IN_PALETTE,
  BUNDLES_ENTRY,
  createFeatureStore,
  resolveProfile,
  type ApplicationMenu,
  type EditorProfile,
  type FeatureId,
} from "@paged-media/shell";

import { profileFromSearch } from "../../../src/profiles/from-url";
import {
  PAGED_FILE_PRESETS,
  PRESETS,
  soloPresetId,
} from "../../../src/profiles/presets";
import { SOLO_PROFILES } from "../../../src/solo/profiles";

describe("solo presets", () => {
  for (const [name, solo] of Object.entries(SOLO_PROFILES)) {
    test(`${name} resolves to its solo profile`, () => {
      const { profile, problems } = resolveProfile(
        { extends: soloPresetId(name) },
        PRESETS,
      );
      expect(problems).toEqual([]);
      expect(profile.chain).toEqual(["full", soloPresetId(name)]);
      expect(profile.bundles).toEqual([
        solo.bundleId,
        ...(solo.alsoBundles ?? []),
      ]);
      expect(profile.panels).toEqual([...solo.panelIds]);
      // An application without tools has no rail (ADR 1270).
      expect(profile.regions["tool-rail"]).toEqual(
        solo.regions?.["tool-rail"] === null
          ? null
          : {
              kind: "list",
              items: [...ALWAYS_IN_PALETTE, ...solo.toolIds, BUNDLES_ENTRY],
            },
      );
      expect(profile.regions.menubar).toEqual({
        kind: "list",
        items: [...solo.menuTopLevels, BUNDLES_ENTRY],
      });
      expect(profile.regions["mode-bar"]).toBeNull();
      expect(profile.modes).toEqual([
        {
          id: "design",
          title: solo.title,
          blurb: solo.blurb,
          slots: solo.slots,
          paletteSuggestions: [...solo.paletteSuggestions],
          menus: ["*"],
        },
      ]);
      expect(profile.documentSizePt).toEqual(solo.documentSizePt);
      expect(profile.storageScope).toBe(`.solo.${solo.bundleId}`);
    });
  }
});

test("Solo Sheet is a worksheet, and a page for a host that stores .paged files", () => {
  const sheet = (presets: typeof PRESETS) =>
    resolveProfile({ extends: "solo:sheet" }, presets).profile;
  const own = sheet(PRESETS);
  expect(own.application?.documentKind).toBe(
    "media.paged.sheet.documentKind.workbook",
  );
  expect(own.documentSizePt).toBeNull();
  const paged = sheet(PAGED_FILE_PRESETS);
  expect(paged.application).toBeNull();
  expect(paged.documentSizePt).toEqual([1400, 900]);
  expect(paged.bundles).toEqual(own.bundles);
  // Panels arranged around a page are not a worksheet's.
  expect(paged.storageScope).not.toBe(own.storageScope);
  const names = (presets: typeof PRESETS) => Object.keys(presets).sort();
  expect(names(PAGED_FILE_PRESETS)).toEqual(names(PRESETS));
});

test("Solo Sheet does not place pictures, so Ctrl+D is Fill down's alone", () => {
  const place: FeatureId = "command:paged.insert.placeImage";
  expect(featuresOf({ extends: "solo:sheet" }).isEnabled(place)).toBe(false);
  expect(featuresOf({ extends: "solo:slide" }).isEnabled(place)).toBe(true);
});

test("Solo Doc's keys are a word processor's", () => {
  const { isEnabled } = featuresOf({ extends: "solo:doc" });
  // A saved Word file would not have the picture.
  expect(isEnabled("command:paged.insert.placeImage")).toBe(false);
  // Option and an arrow move the caret; the command stays in reach.
  expect(
    isEnabled("keybinding:alt+arrowleft→paged.text.decreaseTracking"),
  ).toBe(false);
  expect(isEnabled("command:paged.text.decreaseTracking")).toBe(true);
  expect(isEnabled("tool:paged.tool.type")).toBe(true);
  expect(isEnabled("tool:paged.tool.select")).toBe(false);
});

describe("the applications with files of their own", () => {
  const of = (name: string) => SOLO_PROFILES[name]!.application!;
  /** Every row of `menus`, by what it says or runs. */
  const rows = (menus: readonly ApplicationMenu[]): string[] =>
    menus.flatMap((m) => [
      m.menu,
      ...m.rows.flatMap((row) => {
        if (typeof row === "string") return [row];
        if ("kind" in row) return [];
        return "menu" in row ? rows([row]) : [row.command, row.label];
      }),
    ]);

  for (const [name, make, kind] of [
    ["paged.doc", "New document", "media.paged.doc.documentKind.word"],
    ["paged.slide", "New presentation", "media.paged.slide.documentKind.deck"],
  ] as const) {
    test(`${name} keeps its own files, and says so in its menus`, () => {
      const app = of(name);
      expect(app).toMatchObject({
        documentKind: kind,
        library: true,
        recovery: true,
      });
      expect(app.menus![0]!.rows[0]).toEqual({
        command: "paged.file.new",
        label: make,
      });
      expect(SOLO_PROFILES[name]!.paletteSuggestions[0]).toBe("paged.file.new");
      const { profile } = resolveProfile(
        { extends: soloPresetId(name) },
        PRESETS,
      );
      expect(profile.application).toEqual(app);
    });

    test(`${name}: no row is the publishing editor's`, () => {
      const all = rows(of(name).menus!);
      expect(
        all.filter((row) =>
          /spread|IDML|separation|package|publication|overset|\bstory/i.test(
            row.replace("paged.file.openIdml", ""),
          ),
        ),
      ).toEqual([]);
    });
  }

  test("Doc's bar is a word processor's", () => {
    expect(of("paged.doc").menus!.map((m) => m.menu)).toEqual([
      "File",
      "Edit",
      "View",
      "Insert",
      "Format",
      "Layout",
      "References",
      "Review",
      "Window",
      "Help",
    ]);
  });
});

/** What an editor offers with `profile`'s feature switches. */
function featuresOf(profile: EditorProfile) {
  const store = createFeatureStore();
  const { features } = resolveProfile(profile, PRESETS).profile;
  for (const [id, on] of Object.entries(features))
    store.set(id as FeatureId, on);
  return store;
}

describe("the presets that fill in or look at a document", () => {
  const DESIGN: readonly FeatureId[] = [
    "chrome:context-menu",
    "chrome:all-tools",
    "chrome:settings",
    "keybinding:cmd+,→paged.settings.open",
    "keybinding:ctrl+,→paged.settings.open",
  ];

  for (const preset of ["template-fill", "form", "viewer"]) {
    test(`${preset} shows no inventory of design tools and no settings, until a host asks`, () => {
      const features = featuresOf({ extends: preset });
      for (const id of DESIGN)
        expect([id, features.isEnabled(id)]).toEqual([id, false]);
      // One switch brings one of them back.
      const asked = featuresOf({
        extends: preset,
        features: { "chrome:all-tools": true },
      });
      expect(asked.isEnabled("chrome:all-tools")).toBe(true);
      expect(asked.isEnabled("chrome:settings")).toBe(false);
    });
  }

  test("⌘S saves for who fills in and is no key for who looks; Save a copy is neither's", () => {
    const save: FeatureId = "keybinding:cmd+s→paged.file.savePaged";
    const copy: FeatureId = "keybinding:cmd+shift+s→paged.file.saveCopy";
    const keys = (preset: string) => {
      const features = featuresOf({ extends: preset });
      return [features.isEnabled(save), features.isEnabled(copy)];
    };
    expect(keys("template-fill")).toEqual([true, false]);
    expect(keys("form")).toEqual([true, false]);
    expect(keys("viewer")).toEqual([false, false]);
    expect(keys("full")).toEqual([true, true]);
  });

  test("the presets that edit a publication keep them", () => {
    for (const preset of ["full", "embed-anonymous", "template-constrained"]) {
      const features = featuresOf({ extends: preset });
      for (const id of DESIGN)
        expect([preset, id, features.isEnabled(id)]).toEqual([
          preset,
          id,
          true,
        ]);
    }
  });
});

describe("profileFromSearch", () => {
  test("no parameter is the full editor", () => {
    const { profile, problems } = profileFromSearch("");
    expect(problems).toEqual([]);
    expect(profile.chain).toEqual(["full"]);
    expect(profile.bundles).toBe("all");
    expect(profile.storageScope).toBe("");
  });

  test("?solo= and ?profile= name the same preset", () => {
    const a = profileFromSearch("?solo=paged.draw").profile;
    const b = profileFromSearch("?profile=solo:draw").profile;
    expect(a).toEqual(b);
    expect(a.bundles).toEqual(["media.paged.draw", "media.paged.pdf"]);
  });

  test("an unknown name is the full editor with a problem", () => {
    const { profile, problems } = profileFromSearch("?solo=paged.nothing");
    expect(profile.bundles).toBe("all");
    expect(problems).toHaveLength(1);
  });
});
