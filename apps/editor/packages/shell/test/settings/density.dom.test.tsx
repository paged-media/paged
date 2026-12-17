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

// Setting `paged.density` (state/density.ts; editor ADR "Density
// presets"): Comfortable, Standard (the default, stored as `professional`;
// editor ADR 1248 DL-D3) or Compact, applied as `data-density` on the
// editor's root element — the attribute the density tokens of
// styles/theme.css key on — and switched by three commands under Edit ▸
// Settings ▸ Interface density. Standard is the Direct Layout brief's
// reference geometry; Compact and Comfortable are derived from it.

import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { covers } from "@paged-media/test-kit";

import { EditorRoot } from "../../src/state/editor-root";
import {
  DENSITY_COMMANDS,
  getDensity,
  setDensity,
  useDensityCommands,
} from "../../src/state/density";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import {
  RegistriesProvider,
  useRegistries,
} from "../../src/state/registries-context";
import type { ShellRegistries } from "../../src/state/registries-context";

const KEY = "paged.density";
const root = () => document.querySelector("[data-paged-editor]")!;

let scope: EditorScope;
beforeEach(() => {
  localStorage.clear();
  scope = createEditorScope();
  setEditorStorage(scope, localStorage);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

function mount(onRegistries?: (r: ShellRegistries) => void) {
  function Commands() {
    useDensityCommands();
    const registries = useRegistries();
    useEffect(() => {
      onRegistries?.(registries);
    }, [registries]);
    return null;
  }
  return render(
    <EditorScopeProvider scope={scope}>
      <RegistriesProvider getEditor={() => ({ scope })}>
        <EditorRoot>
          <Commands />
        </EditorRoot>
      </RegistriesProvider>
    </EditorScopeProvider>,
  );
}

describe("setting paged.density", () => {
  test("defaults to Standard (stored as professional) on the editor's root", () => {
    covers("setting:paged.density");
    mount();
    expect(getDensity(scope)).toBe("professional");
    expect(root().getAttribute("data-density")).toBe("professional");
  });

  test("a choice applies at once and survives a reload", () => {
    covers("setting:paged.density");
    mount();
    act(() => setDensity(scope, "compact"));
    expect(root().getAttribute("data-density")).toBe("compact");
    expect(localStorage.getItem(KEY)).toBe("compact");
    cleanup();
    // A new editor over the same storage is what a reload builds.
    scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    mount();
    expect(root().getAttribute("data-density")).toBe("compact");
  });

  test("an unknown stored value falls back to professional", () => {
    covers("setting:paged.density");
    for (const stored of ["dense", "", "COMPACT", '"compact"']) {
      localStorage.setItem(KEY, stored);
      scope = createEditorScope();
      setEditorStorage(scope, localStorage);
      expect(getDensity(scope)).toBe("professional");
    }
  });

  test("blocked storage keeps the default and still switches for the session", () => {
    covers("setting:paged.density");
    setEditorStorage(scope, {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
      removeItem() {},
    });
    mount();
    expect(root().getAttribute("data-density")).toBe("professional");
    act(() => setDensity(scope, "comfortable"));
    expect(root().getAttribute("data-density")).toBe("comfortable");
  });

  test("the three commands switch it, and Edit ▸ Settings ▸ Interface density ticks the one in use", async () => {
    covers(
      "command:paged.view.density.comfortable",
      "command:paged.view.density.professional",
      "command:paged.view.density.compact",
    );
    let registries: ShellRegistries | null = null;
    mount((r) => (registries = r));
    await act(async () => {});
    const r = registries!;
    const paged = { scope };
    for (const density of ["comfortable", "compact", "professional"] as const) {
      await act(async () => {
        await r.commands.invoke(DENSITY_COMMANDS[density]);
      });
      expect(root().getAttribute("data-density")).toBe(density);
      const ticked = r.menus
        .list()
        .filter((m) => m.path.startsWith("Edit/Settings/Interface density/"))
        .filter((m) =>
          typeof m.checked === "function" ? m.checked(paged) : m.checked,
        )
        .map((m) => m.path);
      expect(ticked).toEqual([
        `Edit/Settings/Interface density/${density[0]!.toUpperCase()}${density.slice(1)}`,
      ]);
    }
    // The stored value and the ids keep the old name; the row and the
    // command read Standard (DL-D3).
    const standard = r.menus.get(
      "Edit/Settings/Interface density/Professional",
    )!;
    expect(standard.labelFor?.(paged)).toBe("Standard");
    expect(r.commands.get(DENSITY_COMMANDS.professional)?.title).toBe(
      "Density: standard",
    );
  });

  test("theme.css re-points every density token in both other presets", () => {
    for (const density of ["comfortable", "compact"]) {
      expect(css).toContain(`[data-paged-editor][data-density="${density}"]`);
      expect([...preset(density).keys()].sort()).toEqual(
        [...DENSITY_TOKENS].sort(),
      );
    }
  });

  test("Standard is the brief's reference geometry (DL-D3)", () => {
    const brief = readFileSync(
      new URL(
        "../../../../docs/design/direct-layout/tokens.css",
        import.meta.url,
      ),
      "utf8",
    );
    const ref = (name: string) =>
      Number(new RegExp(`${name}:\\s*([\\d.]+)px`).exec(brief)?.[1]);
    const std = standard();
    const pairs: Array<[string, string]> = [
      ["--dl-header-height", "--chrome-header-h"],
      ["--dl-bar-height", "--density-bar-h"],
      ["--dl-control-height", "--density-control-h"],
      ["--dl-panel-header-height", "--density-panel-header-h"],
      ["--dl-panel-header-height", "--chrome-tabstrip-h"],
      ["--dl-field-radius", "--density-field-radius"],
      ["--dl-panel-radius", "--density-panel-radius"],
      ["--dl-dock-gap", "--density-dock-gutter"],
      ["--dl-panel-inset", "--density-pad"],
      ["--dl-control-gap", "--density-gap"],
      ["--dl-pair-gap", "--density-pair-gap"],
    ];
    expect(pairs.map(([, token]) => [token, std.get(token)])).toEqual(
      pairs.map(([dl, token]) => [token, ref(dl)]),
    );
    // The current cockpit's one-row context toolbar keeps its own height;
    // the 76 px two-row bar is the Direct Layout shell's.
    expect(std.get("--chrome-toolbar-h")).toBe(44);
  });

  test("Compact and Comfortable are Standard × 7/8 and × 9/8, to the nearest pixel", () => {
    const std = standard();
    for (const [density, factor] of [
      ["compact", 7 / 8],
      ["comfortable", 9 / 8],
    ] as const) {
      const values = preset(density);
      const off = DENSITY_TOKENS.filter(
        (token) =>
          values.get(token) !== Math.floor(std.get(token)! * factor + 0.5),
      ).map((token) => `${density} ${token}: ${values.get(token)}`);
      expect(off).toEqual([]);
    }
  });
});

const css = readFileSync(
  new URL("../../src/styles/theme.css", import.meta.url),
  "utf8",
);

/** The density tokens: every `--density-*` and chrome bar height. */
const DENSITY_TOKENS = [
  "--density-control-h",
  "--density-row-h",
  "--density-icon",
  "--density-pad",
  "--density-section-gap",
  "--density-bar-h",
  "--density-panel-header-h",
  "--density-field-radius",
  "--density-panel-radius",
  "--density-dock-gutter",
  "--density-gap",
  "--density-pair-gap",
  "--chrome-header-h",
  "--chrome-toolbar-h",
  "--chrome-tabstrip-h",
  "--chrome-titlebar-h",
  "--chrome-modebar-h",
] as const;

/** The px values a block declares, by the text that opens it. */
function pxValues(head: string): Map<string, number> {
  const at = css.indexOf(head);
  if (at < 0) throw new Error(`no ${head} block in theme.css`);
  const body = css
    .slice(css.indexOf("{", at) + 1, css.indexOf("\n}", at))
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, number>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([\d.]+)px\s*;/g))
    out.set(m[1]!, Number(m[2]));
  return out;
}

const standard = (): Map<string, number> => {
  const all = pxValues(":root,");
  return new Map(DENSITY_TOKENS.map((t) => [t, all.get(t)!]));
};
const preset = (density: string) =>
  pxValues(`[data-paged-editor][data-density="${density}"]`);

describe("the density tokens", () => {
  test("Standard defines every density token", () => {
    const missing = DENSITY_TOKENS.filter(
      (t) => standard().get(t) === undefined,
    );
    expect(missing).toEqual([]);
  });
});
