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

// The shell's Settings pages (Direct Layout ST; the brief's 12.04 – 12.32):
// each page changes the value its owner's own surfaces use, and each is
// proved here through the window as a user reaches it.

import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { setActiveStrings } from "@paged-media/strings";
import { covers } from "@paged-media/test-kit";

import { paletteRecentsOf } from "../../src/chrome/palette-recents";
import { ModifierHints } from "../../src/overlays/modifier-hints";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { getViewToggle, setViewToggle } from "../../src/state/view-toggles";
import { viewPreferences } from "../../src/state/view-preferences";
import { settingBinding } from "../../src/settings/bindings";
import { setHostSettingsPolicy } from "../../src/settings/host-policy";
import {
  all,
  Editor,
  german,
  H,
  key,
  mount,
  need,
  open,
  q,
  typeInto,
  installSettingsHarness,
} from "./settings-harness";

installSettingsHarness();

const commit = (el: HTMLInputElement) => key(el, "Enter");

describe("Settings pages", () => {
  test("DL-12.10 — the shortcut lookup names Smart guides for a captured ⌘U and leaves them on; Escape twice stops the capture, then leaves with the focus", async () => {
    const scope = mount();
    act(() => {
      H.commands!.register({
        id: "paged.view.smartGuides",
        title: "Smart guides",
        category: "View",
        handler: () => {
          setViewToggle(
            scope,
            "smartGuides",
            !getViewToggle(scope, "smartGuides"),
          );
        },
      });
      H.commands!.register({
        id: "paged.text.underline",
        title: "Underline",
        category: "Text",
        handler: () => {},
        when: () => false,
      });
      const keys = H.registries!.keybindings;
      keys.register({ key: "cmd+u", command: "paged.view.smartGuides" });
      keys.register({ key: "ctrl+u", command: "paged.view.smartGuides" });
      keys.register({
        key: "cmd+u",
        command: "paged.text.underline",
        when: () => false,
      });
      keys.register({
        key: "ctrl+u",
        command: "paged.text.underline",
        when: () => false,
      });
    });
    expect(getViewToggle(scope, "smartGuides")).toBe(true);
    const opener = need("[data-opener]");
    act(() => opener.focus());
    await open(scope, { page: "shortcuts" });
    const recorder = need("[data-shortcut-recorder]");
    act(() => recorder.click());
    expect(recorder.getAttribute("data-shortcut-recorder")).toBe("recording");
    key(recorder, "u", { metaKey: true, code: "KeyU" });
    expect(
      need("[data-shortcut-pressed]").getAttribute("data-shortcut-pressed"),
    ).toBe("cmd+u");
    const hits = all("[data-shortcut-result]").map((r) =>
      r.getAttribute("data-shortcut-result"),
    );
    expect(hits).toContain("paged.view.smartGuides");
    // Looked up, never run: Smart guides are still on.
    expect(getViewToggle(scope, "smartGuides")).toBe(true);
    expect(H.ran.filter((id) => id !== "paged.settings.open")).toEqual([]);
    // The first Escape stops a capture; the second leaves Settings.
    act(() => recorder.click());
    key(recorder, "Escape");
    expect(recorder.getAttribute("data-shortcut-recorder")).toBe("idle");
    expect(q("[data-settings-dialog]")).not.toBeNull();
    key(recorder, "Escape");
    expect(q("[data-settings-dialog]")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(getViewToggle(scope, "smartGuides")).toBe(true);
  });

  test("DL-22.11 — Alt+Shift+O recorded on a non-US keyboard finds Go to object tree without moving the focus or running it; a key two commands share names the other, and the tool holds stand apart", async () => {
    const scope = mount();
    const ran: string[] = [];
    act(() => {
      H.commands!.register({
        id: "paged.view.objectTree",
        title: "Go to object tree",
        category: "View",
        handler: () => {
          ran.push("paged.view.objectTree");
        },
      });
      H.commands!.register({
        id: "paged.object.createOutlines",
        title: "Create outlines",
        category: "Object",
        handler: () => {
          ran.push("paged.object.createOutlines");
        },
        when: () => false,
      });
      const keys = H.registries!.keybindings;
      keys.register({ key: "alt+shift+o", command: "paged.view.objectTree" });
      keys.register({
        key: "alt+shift+o",
        command: "paged.object.createOutlines",
        when: () => false,
      });
    });
    await open(scope, { page: "shortcuts" });
    const recorder = need("[data-shortcut-recorder]");
    act(() => recorder.focus());
    act(() => recorder.click());
    // A German Mac layout: Option+Shift+O types "Ø"; the key is still O.
    key(recorder, "Ø", { altKey: true, shiftKey: true, code: "KeyO" });
    expect(
      need("[data-shortcut-pressed]").getAttribute("data-shortcut-pressed"),
    ).toBe("alt+shift+o");
    const hits = all("[data-shortcut-result]").map((r) =>
      r.getAttribute("data-shortcut-result"),
    );
    expect(hits).toContain("paged.view.objectTree");
    // Looked up, never run, and the focus stays on the recorder.
    expect(ran).toEqual([]);
    expect(H.ran.filter((id) => id !== "paged.settings.open")).toEqual([]);
    expect(document.activeElement).toBe(recorder);
    // The shared key: each row names the other command.
    const shared = need(
      '[data-shortcut-result="paged.view.objectTree"] [data-shortcut-shared]',
    );
    expect(shared.getAttribute("data-shortcut-shared")).toBe(
      "paged.object.createOutlines",
    );
    expect(shared.textContent).toContain("Create outlines");
    // A held key is a tool hold, not a command: Space finds Pan alone.
    act(() => recorder.click());
    key(recorder, " ", { code: "Space" });
    expect(all("[data-shortcut-result]")).toHaveLength(0);
    expect(
      all("[data-shortcut-hold]").map((r) =>
        r.getAttribute("data-shortcut-hold"),
      ),
    ).toEqual(["pan"]);
    expect(ran).toEqual([]);
  });

  test("DL-12.11 — Polygon's hints recede after five uses, apart from Rectangle's, and resetting Polygon leaves Rectangle's count @dl:DL-C-paged.modifierHints.uses @dl:DL-C-paged.modifierHints.always", async () => {
    const scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    const hints = [{ keys: ["shift"], label: "Constrain" }] as never;
    const take = (toolId: string) => {
      const view = render(
        <EditorScopeProvider scope={scope}>
          <ModifierHints toolId={toolId} hints={hints} />
        </EditorScopeProvider>,
      );
      const shown =
        view.container.querySelector(`[data-modifier-hints="${toolId}"]`) !==
        null;
      view.unmount();
      return shown;
    };
    for (let i = 0; i < 5; i++) expect(take("paged.tool.polygon")).toBe(true);
    expect(take("paged.tool.rectangle")).toBe(true);
    // The sixth take-up: Polygon's hints have receded, Rectangle's not.
    expect(take("paged.tool.polygon")).toBe(false);
    expect(take("paged.tool.rectangle")).toBe(true);
    // Reset Polygon alone, from Settings ▸ Hints and learning.
    render(<Editor scope={scope} />);
    await open(scope, { page: "hints" });
    act(() => need('[data-reset-tool="paged.tool.polygon"]').click());
    expect(settingBinding("paged.modifierHints.uses")!.get(scope)).toEqual({
      "paged.tool.rectangle": 2,
    });
    expect(
      JSON.parse(localStorage.getItem("paged.modifierHints.uses")!),
    ).toEqual({
      "paged.tool.rectangle": 2,
    });
    act(() => need("[data-settings-done]").click());
    expect(take("paged.tool.polygon")).toBe(true);
    // Never: no strip for any tool; Always: past the first five too.
    act(() =>
      settingBinding("paged.modifierHints.always")!.set(scope, "never"),
    );
    expect(take("paged.tool.rectangle")).toBe(false);
    expect(localStorage.getItem("paged.modifierHints.always")).toBe("never");
    act(() =>
      settingBinding("paged.modifierHints.always")!.set(scope, "always"),
    );
    for (let i = 0; i < 6; i++) expect(take("paged.tool.polygon")).toBe(true);
    expect(localStorage.getItem("paged.modifierHints.always")).toBe("true");
  });

  test("DL-12.17 — in German, 0,125 in in Gridline every reads 9 pt, an invalid length explains itself, and Revert restores the grid and the snap step @dl:DL-C-view.showGrid", async () => {
    setActiveStrings(german());
    const scope = mount();
    await open(scope, { page: "grid" });
    const every = need<HTMLInputElement>(
      '[data-setting-control="paged.viewPreferences"]',
    );
    expect(every.value).toBe("72 pt");
    const step = () => need("[data-snap-step]").textContent;
    expect(step()).toContain("9 pt");
    typeInto(every, "0,125 in");
    commit(every);
    expect(every.value).toBe("9 pt");
    expect(viewPreferences(scope).gridEvery).toBe(9);
    expect(step()).toContain("1,13 pt");
    typeInto(every, "zwölf");
    commit(every);
    expect(every.getAttribute("aria-invalid")).toBe("true");
    const error = need('[data-field-error="paged.viewPreferences"]');
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("Länge");
    expect(viewPreferences(scope).gridEvery).toBe(9);
    // The grid and its snap toggles stay independent and session scoped.
    act(() => need('[data-setting-control="view.showGrid"]').click());
    expect(getViewToggle(scope, "showGrid")).toBe(true);
    expect(getViewToggle(scope, "snapToGrid")).toBe(false);
    act(() => need("[data-settings-revert]").click());
    expect(viewPreferences(scope).gridEvery).toBe(72);
    expect(step()).toContain("9 pt");
    expect(getViewToggle(scope, "showGrid")).toBe(false);
    expect(localStorage.getItem("paged.viewPreferences")).toBeNull();
  });

  test("DL-12.18 — a custom 30° ray and intersections return when Smart guides come back from View, and equal gaps stay off", async () => {
    const scope = mount();
    await open(scope, { page: "smart-guides" });
    const angle = need<HTMLInputElement>(
      '[data-setting-control="paged.viewPreferences.customAngle"]',
    );
    typeInto(angle, "30");
    commit(angle);
    expect(need("[data-angle-ray]").getAttribute("data-angle-ray")).toBe("30");
    act(() =>
      need('[data-setting-control="paged.viewPreferences.spacing"]').click(),
    );
    act(() => need('[data-setting-control="view.smartGuides"]').click());
    expect(getViewToggle(scope, "smartGuides")).toBe(false);
    // Off: the choices are kept and the page says how to come back.
    expect(q("[data-smart-guides-off]")).not.toBeNull();
    act(() => need("[data-settings-done]").click());
    // View ▸ Smart guides turns them on again.
    act(() => setViewToggle(scope, "smartGuides", true));
    await open(scope, { page: "smart-guides" });
    expect(q("[data-smart-guides-off]")).toBeNull();
    expect(need("[data-angle-ray]").getAttribute("data-angle-ray")).toBe("30");
    const prefs = viewPreferences(scope);
    expect(prefs.customAngle).toBe(30);
    expect(prefs.intersections).toBe(true);
    expect(prefs.spacing).toBe(false);
    expect(
      need<HTMLInputElement>(
        '[data-setting-control="paged.viewPreferences.intersections"]',
      ).checked,
    ).toBe(true);
  });

  test("DL-C-paged.viewPreferences — the capture distance is its own field, refused outside 1–20 px, apart from the grid's distances", async () => {
    const scope = mount();
    await open(scope, { page: "snapping" });
    const tolerance = need<HTMLInputElement>(
      '[data-setting-control="paged.viewPreferences.tolerancePx"]',
    );
    typeInto(tolerance, "25");
    commit(tolerance);
    expect(tolerance.getAttribute("aria-invalid")).toBe("true");
    expect(viewPreferences(scope).tolerancePx).toBe(4);
    typeInto(tolerance, "0");
    commit(tolerance);
    expect(viewPreferences(scope).tolerancePx).toBe(4);
    typeInto(tolerance, "12");
    commit(tolerance);
    expect(viewPreferences(scope).tolerancePx).toBe(12);
    expect(
      need("[data-capture-preview]").getAttribute("data-capture-preview"),
    ).toBe("12");
    // The grid's measured distance is untouched.
    expect(viewPreferences(scope).gridEvery).toBe(72);
  });

  test("DL-C-view.headingAnchors — Hide all inspection overlays hides heading anchors and issue markers and leaves the remembered aids", async () => {
    covers(
      "setting:view.headingAnchors",
      "setting:view.issueMarkers",
      "setting:view.xray",
      "setting:view.typography",
    );
    const scope = mount();
    act(() => {
      setViewToggle(scope, "headingAnchors", true);
      setViewToggle(scope, "issueMarkers", true);
      setViewToggle(scope, "xray", true);
      setViewToggle(scope, "typography", true);
      setViewToggle(scope, "guides", false);
    });
    await open(scope, { page: "inspect" });
    expect(
      need<HTMLInputElement>('[data-setting-control="view.headingAnchors"]')
        .checked,
    ).toBe(true);
    act(() => need("[data-inspect-hide-all]").click());
    expect(getViewToggle(scope, "headingAnchors")).toBe(false);
    expect(getViewToggle(scope, "issueMarkers")).toBe(false);
    expect(getViewToggle(scope, "xray")).toBe(false);
    expect(getViewToggle(scope, "typography")).toBe(false);
    // The editing aids are another group: ruler guides stay hidden as
    // chosen, overset markers stay shown.
    expect(getViewToggle(scope, "guides")).toBe(false);
    expect(getViewToggle(scope, "oversetMarkers")).toBe(true);
  });

  test("DL-12.30 — Clear recent commands empties the list and keeps the preset, the workspace, the library and the actions @dl:DL-C-paged.palette.recents.v1", async () => {
    const kept: Record<string, string> = {
      "paged.newDocument.v1": '{"preset":"a4"}',
      "paged.workflowMode": "data",
      "paged.library": '{"files":[{"name":"Annual"}]}',
      "paged.actions.v1":
        '{"version":1,"actions":[{"id":"a1","name":"Mine","steps":[]}]}',
      "paged.exportPdf.presets.v1": '[{"name":"A4 print","options":{}}]',
    };
    for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
    const scope = mount();
    for (const id of ["a", "b", "c", "d", "e"])
      paletteRecentsOf(scope).push(`paged.test.${id}`);
    expect(paletteRecentsOf(scope).list().length).toBe(5);
    await open(scope, { page: "stored" });
    expect(
      need('[data-stored-value="paged.palette.recents.v1"]').textContent,
    ).toBe("5 items");
    act(() => need('[data-reset-choice="paged.palette.recents.v1"]').click());
    act(() => need("[data-settings-done]").click());
    await open(scope, { page: "stored" });
    expect(
      need('[data-stored-value="paged.palette.recents.v1"]').textContent,
    ).toBe("0 items");
    expect(paletteRecentsOf(scope).list()).toEqual([]);
    expect(localStorage.getItem("paged.palette.recents.v1")).toBeNull();
    for (const [k, v] of Object.entries(kept))
      expect(localStorage.getItem(k)).toBe(v);
  });

  test("DL-12.32 — with no collaboration service there is no Share and no invitation control; the PDF route hands over to Export PDF and nothing is shared", async () => {
    const scope = mount();
    expect(q("[data-collab-share]")).toBeNull();
    let exported = 0;
    act(() => {
      H.commands!.register({
        id: "paged.file.exportPdf",
        title: "Export PDF…",
        handler: () => {
          exported++;
        },
      });
    });
    await open(scope, { page: "collaboration" });
    expect(
      need("[data-collaboration]").getAttribute("data-collaboration"),
    ).toBe("none");
    expect(q("[data-collab-invite]")).toBeNull();
    act(() => need('[data-collab-route="paged.file.exportPdf"]').click());
    // The route is the export dialog's: it opened, and Settings made way.
    expect(exported).toBe(1);
    expect(q("[data-settings-dialog]")).toBeNull();
    expect(H.ran).toEqual(["paged.settings.open", "paged.file.exportPdf"]);
    // Nothing was shared: still no Share, still no service.
    expect(q("[data-collab-share]")).toBeNull();
    await open(scope, { page: "collaboration" });
    expect(
      need("[data-collaboration]").getAttribute("data-collaboration"),
    ).toBe("none");
    act(() => need("[data-settings-done]").click());
    // With a service, Settings says the host provides it; the sharing
    // itself is the host's, so the editor still draws no button of its own.
    act(() => setHostSettingsPolicy(scope, { collaboration: true }));
    await open(scope, { page: "collaboration" });
    expect(
      need("[data-collaboration]").getAttribute("data-collaboration"),
    ).toBe("host");
    expect(q("[data-collab-share]")).toBeNull();
  });

  test("DL-C-paged.units — the unit is a display choice: lengths read in it, and nothing of the document runs", async () => {
    const scope = mount();
    await open(scope, { page: "units" });
    expect(need("[data-units-example]").textContent).toContain("595 × 842 pt");
    act(() =>
      need('[data-setting-row="paged.units"] [data-choice="mm"]').click(),
    );
    expect(need("[data-units-example]").textContent).toContain("210 × 297 mm");
    act(() =>
      need('[data-setting-row="paged.units"] [data-choice="in"]').click(),
    );
    expect(need("[data-units-example]").textContent).toContain(
      "8.27 × 11.69 in",
    );
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.units")).toBe("in");
    expect(H.ran).toEqual(["paged.settings.open"]);
  });

  test("DL-C-paged.density — the saved density preset shows as chosen, and contrast follows the system until a choice is made @dl:DL-C-paged.contrast", async () => {
    covers(
      "setting:paged.density",
      "setting:paged.contrast",
      "setting:paged.textSize",
    );
    localStorage.setItem("paged.density", "compact");
    window.matchMedia = ((query: string) => ({
      matches: query === "(prefers-contrast: more)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as never;
    const scope = mount();
    await open(scope, { page: "density" });
    expect(
      need(
        '[data-setting-row="paged.density"] [data-choice="compact"]',
      ).getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      need(
        '[data-setting-row="paged.contrast"] [data-choice="system"]',
      ).getAttribute("aria-checked"),
    ).toBe("true");
    expect(need("[data-paged-editor]").getAttribute("data-contrast")).toBe(
      "more",
    );
    act(() =>
      need(
        '[data-setting-row="paged.contrast"] [data-choice="standard"]',
      ).click(),
    );
    expect(need("[data-paged-editor]").getAttribute("data-contrast")).toBe(
      "standard",
    );
    key(
      need('[data-setting-row="paged.contrast"] [data-choice="standard"]'),
      "Escape",
    );
    expect(need("[data-paged-editor]").getAttribute("data-contrast")).toBe(
      "more",
    );
    expect(localStorage.getItem("paged.density")).toBe("compact");
    // The text size grows the rows with it.
    await open(scope, { page: "density" });
    act(() =>
      need('[data-setting-row="paged.textSize"] [data-choice="15"]').click(),
    );
    expect(need("[data-paged-editor]").getAttribute("data-text-size")).toBe(
      "15",
    );
    expect(localStorage.getItem("paged.textSize")).toBe("15");
  });
});
