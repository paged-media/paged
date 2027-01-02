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

// The URL flags: configuration a page load carries in its query string.
//
//   · `url.debug` (debug-flags.ts): `?debug=a,b` turns on per-load
//     developer diagnostics; read once at module load.
//   · `url.solo` (profiles/from-url.ts): `?solo=<profile>` boots a
//     single-plugin application, the preset `solo:<name>`; resolution is
//     TOTAL — anything that is not a known profile boots the ordinary
//     editor.
//   · `url.profile` (profiles/from-url.ts): `?profile=<preset>` boots the
//     editor as a named preset (docs/composable-editor.md §5.4); an
//     unknown name boots the ordinary editor with a problem.

import { afterEach, describe, expect, test } from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";
import {
  createEditorScope,
  directoryEntry,
  planReset,
} from "@paged-media/shell";

import { profileFromSearch } from "../../../src/profiles/from-url";
import { PRESETS } from "../../../src/profiles/presets";
import { SOLO_NAMES, SOLO_PROFILES } from "../../../src/solo/profiles";

type DebugFlags = typeof import("../../../src/app/debug-flags");

let loads = 0;
/** Evaluate debug-flags.ts afresh at `search`: what a page load does. */
async function loadAt(search: string | undefined): Promise<DebugFlags> {
  if (search === undefined) stubGlobal("location", undefined);
  else stubGlobal("location", { search });
  loads++;
  return import(`../../../src/app/debug-flags.ts?load=${loads}`);
}

afterEach(() => unstubAllGlobals());

/** A launch parameter is the host's (ch34): a row of the embedded page at
 *  most, and no local reset ever lists it. */
function expectHostParameter(id: string, section: string | null): void {
  const entry = directoryEntry(id)!;
  expect({
    storage: entry.storage,
    scope: entry.scope,
    section: entry.section,
    resetGroup: entry.resetGroup,
    protected: entry.protected,
  }).toEqual({
    storage: "url",
    scope: "host",
    section,
    resetGroup: null,
    protected: false,
  });
  const scope = createEditorScope();
  for (const group of ["all", "workspace", "stored", "appearance"])
    expect(planReset(scope, group).rows.map((r) => r.entry.id)).not.toContain(
      id,
    );
}

describe("setting url.debug", () => {
  test("absent: every flag is off", async () => {
    covers("setting:url.debug");
    const mod = await loadAt("");
    for (const flag of mod.DEBUG_FLAGS) expect(mod.debugFlag(flag)).toBe(false);
  });

  test("DL-C-url.debug — a launch link turns on only the declared diagnostics, refuses any other name, and none of them is a Settings row or a reset", async () => {
    covers("setting:url.debug");
    expectHostParameter("url.debug", null);
    const one = await loadAt("?debug=hits");
    expect(one.debugFlag("hits")).toBe(true);
    expect(one.debugFlag("hud")).toBe(false);
    const many = await loadAt("?x=1&debug= hits , ,timing,hud,");
    expect(many.debugFlag("hits")).toBe(true);
    expect(many.debugFlag("hud")).toBe(true);
    // An undeclared name is refused, never a flag of its own.
    const asked = many.debugFlag as (name: string) => boolean;
    expect(asked("timing")).toBe(false);
    expect(asked("")).toBe(false);
    expect([...many.DEBUG_FLAGS].sort()).toEqual([
      "chaos",
      "hits",
      "hud",
      "panels",
    ]);
  });

  test("read once per load: a later URL change does not flip a flag", async () => {
    covers("setting:url.debug");
    const mod = await loadAt("?debug=hits");
    stubGlobal("location", { search: "" });
    expect(mod.debugFlag("hits")).toBe(true);
  });

  test("no location at all (a worker, a test) means no flags", async () => {
    covers("setting:url.debug");
    const mod = await loadAt(undefined);
    expect(mod.debugFlag("hits")).toBe(false);
  });
});

describe("setting url.solo", () => {
  test("DL-C-url.solo — the link constrains the editor to the one module it names, in its own storage scope; an unknown module is refused and no reset touches it", () => {
    covers("setting:url.solo");
    expectHostParameter("url.solo", "embedded");
    const draw = profileFromSearch("?solo=paged.draw");
    expect(draw.problems).toEqual([]);
    // Draw alone still reads an Illustrator file, or one page of a PDF: the
    // PDF module comes with it, and nothing else does.
    expect(draw.profile.bundles).toEqual([
      SOLO_PROFILES["paged.draw"]!.bundleId,
      "media.paged.pdf",
    ]);
    expect(draw.profile.storageScope).toBe(
      `.solo.${SOLO_PROFILES["paged.draw"]!.bundleId}`,
    );
    for (const unknown of [
      "paged.pdf",
      "draw",
      "../paged.draw",
      "PAGED.DRAW",
    ]) {
      const { profile } = profileFromSearch(
        `?solo=${encodeURIComponent(unknown)}`,
      );
      expect({ unknown, bundles: profile.bundles }).toEqual({
        unknown,
        bundles: "all",
      });
    }
  });

  test("absent, empty or unknown: the ordinary editor", () => {
    covers("setting:url.solo");
    for (const search of [
      "",
      "?solo=",
      "?solo=paged.pdf",
      "?solo=draw",
      "?other=1",
    ]) {
      const { profile } = profileFromSearch(search);
      expect({
        search,
        bundles: profile.bundles,
        scope: profile.storageScope,
      }).toEqual({
        search,
        bundles: "all",
        scope: "",
      });
    }
  });

  test("every declared profile boots its bundle, and the ones it names beside it, in its own storage scope", () => {
    covers("setting:url.solo");
    const names = [...SOLO_NAMES].sort();
    expect(names).toEqual([
      "paged.data",
      "paged.doc",
      "paged.draw",
      "paged.image",
      "paged.sheet",
      "paged.slide",
      "paged.web",
    ]);
    for (const name of names) {
      const { profile, problems } = profileFromSearch(
        `?solo=${encodeURIComponent(name)}`,
      );
      const bundleId = `media.${name}`;
      expect(problems).toEqual([]);
      expect(profile.bundles).toEqual([
        bundleId,
        ...(name === "paged.draw" ? ["media.paged.pdf"] : []),
      ]);
      // A worksheet's panels are kept apart from those of the page it was on.
      expect(profile.storageScope).toBe(
        `.solo.${bundleId}${name === "paged.sheet" ? ".workbook" : ""}`,
      );
      expect(profile.modes).not.toBe("all");
    }
  });

  test("other parameters do not get in the way", () => {
    covers("setting:url.solo");
    expect(
      profileFromSearch("?debug=hits&solo=paged.sheet&x").profile.bundles,
    ).toEqual(["media.paged.sheet"]);
  });
});

describe("setting url.profile", () => {
  test("DL-C-url.profile — the capability preset is checked before the editor opens: a known one resolves, an unknown one is refused with the closest name, and no reset touches it", () => {
    covers("setting:url.profile");
    expectHostParameter("url.profile", "embedded");
    const viewer = profileFromSearch("?profile=viewer");
    expect(viewer.problems).toEqual([]);
    expect(viewer.profile.chain.at(-1)).toBe("viewer");
    const misspelt = profileFromSearch("?profile=veiwer");
    expect(misspelt.profile.bundles).toBe("all");
    expect(misspelt.problems.map((p) => p.code)).toEqual(["unknownPreset"]);
    expect(misspelt.problems[0]!.suggestion).toBe("viewer");
  });

  test("names a preset", () => {
    covers("setting:url.profile");
    for (const name of Object.keys(PRESETS)) {
      const { profile, problems } = profileFromSearch(
        `?profile=${encodeURIComponent(name)}`,
      );
      expect({ name, problems }).toEqual({ name, problems: [] });
      expect(profile.chain[profile.chain.length - 1]).toBe(name);
    }
  });

  test("wins over ?solo= when both are given", () => {
    covers("setting:url.profile");
    expect(
      profileFromSearch("?solo=paged.draw&profile=full").profile.bundles,
    ).toBe("all");
  });

  test("an unknown preset is the ordinary editor with a problem", () => {
    covers("setting:url.profile");
    const { profile, problems } = profileFromSearch("?profile=nothing");
    expect(profile.bundles).toBe("all");
    expect(problems).toEqual([
      {
        path: "extends",
        message: 'unknown preset "nothing"',
        code: "unknownPreset",
        preset: "nothing",
        suggestion: null,
      },
    ]);
  });
});
