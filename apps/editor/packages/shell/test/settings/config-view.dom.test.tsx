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

// The view options of the configuration inventory (Direct Layout ST, the
// brief's ch34), one test each: the editing aids are this browser's
// choices, remembered together under `paged.view.editingAids` in the
// editor's own storage; the grids, the snapping, the previews and the
// screen mode are the session's and are never written anywhere; the
// formatting target is the editor's working state, in no Settings row and
// no reset. Each is per editor, and each reset restores only its group.

import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { PropsWithChildren } from "react";

import {
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import { overlayShown } from "../../src/state/editing-aids";
import {
  FormattingAffectsProvider,
  useFormattingAffects,
} from "../../src/state/formatting-affects-context";
import {
  ScreenModeProvider,
  useScreenMode,
} from "../../src/state/screen-mode-context";
import { snapSettingsOf } from "../../src/state/view-settings-sync";
import {
  getViewToggle,
  setViewToggle,
  viewModeOf,
  type EditingAidToggle,
  type ViewToggle,
} from "../../src/state/view-toggles";
import { viewPreferences } from "../../src/state/view-preferences";
import { settingBinding } from "../../src/settings/bindings";
import { searchSettings } from "../../src/settings/search";
import { createStrings } from "@paged-media/strings";
import {
  editorOn,
  expectEntry,
  expectNoResetListed,
  expectResetRestores,
  recordingStorage,
} from "./config-contract";
import {
  installSettingsHarness,
  key,
  mount,
  need,
  open,
  q,
} from "./settings-harness";

installSettingsHarness();

const AIDS_KEY = "paged.view.editingAids";

/**
 * An editing aid: this browser's choice (scope app), kept with the other
 * aids under `paged.view.editingAids` in the editor's OWN storage, per
 * editor, restored by the aids reset. Returns the editor it changed.
 */
function expectRememberedAid(
  which: EditingAidToggle,
  section: "editing-aids" | "text-aids",
): { a: EditorScope; on: boolean } {
  const id = `view.${which}`;
  expectEntry(id, {
    storage: "memory",
    scope: "app",
    section,
    resetGroup: "aids",
    protected: false,
  });
  const sa = recordingStorage();
  const sb = recordingStorage();
  const a = editorOn(sa);
  const b = editorOn(sb);
  const on = !(settingBinding(id)!.defaults as boolean);
  setViewToggle(a, which, on);
  // Per editor: B did not move, and its storage saw nothing.
  expect(getViewToggle(b, which)).toBe(!on);
  expect(sb.touched).toEqual([]);
  // Kept in A's storage, under the aids' one key, never the page's.
  expect(new Set(sa.touched)).toEqual(new Set([AIDS_KEY]));
  expect(JSON.parse(sa.data.get(AIDS_KEY)!)[which]).toBe(on);
  expect(localStorage.length).toBe(0);
  // The next editor on the same storage starts with the choice.
  expect(getViewToggle(editorOn(sa), which)).toBe(on);
  expectResetRestores(a, id, "aids");
  expect(JSON.parse(sa.data.get(AIDS_KEY)!)[which]).toBe(!on);
  setViewToggle(a, which, on);
  return { a, on };
}

/**
 * A session view option: per editor, written to NO storage (the next
 * editor on the same storage starts at the default), restored by `group`.
 */
function expectSessionOption(
  which: ViewToggle,
  section: string,
  group: string,
): EditorScope {
  const id = `view.${which}`;
  expectEntry(id, {
    storage: "memory",
    scope: "session",
    section,
    resetGroup: group,
    protected: false,
  });
  const sa = recordingStorage();
  const a = editorOn(sa);
  const b = editorOn(recordingStorage());
  const on = !(settingBinding(id)!.defaults as boolean);
  setViewToggle(a, which, on);
  expect(getViewToggle(b, which)).toBe(!on);
  expect(sa.touched).toEqual([]);
  expect(localStorage.length).toBe(0);
  expect(getViewToggle(editorOn(sa), which)).toBe(!on);
  expectResetRestores(a, id, group);
  setViewToggle(a, which, on);
  return a;
}

/** The setting's row on its Settings page reads and changes the same
 *  value; Escape puts the session's value back. */
async function expectHomeRow(which: ViewToggle, page: string) {
  const scope = mount();
  const id = `view.${which}`;
  await open(scope, { page });
  const control = need<HTMLInputElement>(`[data-setting-control="${id}"]`);
  const before = getViewToggle(scope, which);
  expect(control.checked).toBe(before);
  act(() => control.click());
  expect(getViewToggle(scope, which)).toBe(!before);
  key(control, "Escape");
  expect(q("[data-settings-dialog]")).toBeNull();
  expect(getViewToggle(scope, which)).toBe(before);
}

const drawn = (scope: EditorScope, overlay: string, mode = "normal") =>
  overlayShown(
    overlay,
    (w) => getViewToggle(scope, w),
    mode as "normal" | "preview",
  );

describe("the configuration inventory: remembered editing aids", () => {
  test("DL-C-view.frameEdges — the frame edges are this browser's aid, kept in the editor's storage; the selection's own handles do not depend on it", async () => {
    const { a, on } = expectRememberedAid("frameEdges", "editing-aids");
    expect(on).toBe(true);
    expect(drawn(a, "paged.overlay.frameEdges")).toBe(true);
    setViewToggle(a, "frameEdges", false);
    expect(drawn(a, "paged.overlay.frameEdges")).toBe(false);
    // Handles and edges of the selected frame stay: they are chrome.
    expect(drawn(a, "paged.selection-chrome")).toBe(true);
    expect(drawn(a, "paged.resize-handles")).toBe(true);
    await expectHomeRow("frameEdges", "editing-aids");
  });

  test("DL-C-view.marginsColumns — margins and columns are a remembered aid, drawn while on and never in a proof", async () => {
    const { a, on } = expectRememberedAid("marginsColumns", "editing-aids");
    expect(on).toBe(false);
    expect(drawn(a, "paged.margin-guides")).toBe(false);
    setViewToggle(a, "marginsColumns", true);
    expect(drawn(a, "paged.margin-guides")).toBe(true);
    expect(drawn(a, "paged.margin-guides", "preview")).toBe(false);
    await expectHomeRow("marginsColumns", "editing-aids");
  });

  test("DL-C-view.guides — hiding ruler guides stops guide snapping and leaves grid and point snapping as chosen", async () => {
    const { a, on } = expectRememberedAid("guides", "editing-aids");
    expect(on).toBe(false);
    setViewToggle(a, "snapToGrid", true);
    const prefs = viewPreferences(a);
    expect(snapSettingsOf(a, prefs).guides).toBe(false);
    expect(snapSettingsOf(a, prefs).grid).toBe(true);
    expect(getViewToggle(a, "snapToPoints")).toBe(true);
    setViewToggle(a, "guides", true);
    expect(snapSettingsOf(a, prefs).guides).toBe(true);
    expect(snapSettingsOf(a, prefs).grid).toBe(true);
    await expectHomeRow("guides", "editing-aids");
  });

  test("DL-C-view.baselineGrid — the baseline grid is a remembered aid of this browser", async () => {
    const { a, on } = expectRememberedAid("baselineGrid", "editing-aids");
    expect(on).toBe(true);
    expect(drawn(a, "paged.overlay.baselineGrid")).toBe(true);
    expect(drawn(a, "paged.overlay.baselineGrid", "preview")).toBe(false);
    await expectHomeRow("baselineGrid", "editing-aids");
  });

  test("DL-C-view.textThreads — text threads are a remembered text aid; the route lines draw only while it is on", async () => {
    const { a, on } = expectRememberedAid("textThreads", "text-aids");
    expect(on).toBe(true);
    expect(drawn(a, "paged.overlay.threadLines")).toBe(true);
    setViewToggle(a, "textThreads", false);
    expect(drawn(a, "paged.overlay.threadLines")).toBe(false);
    await expectHomeRow("textThreads", "text-aids");
  });

  test("DL-C-view.oversetMarkers — hiding the markers keeps the choice through a proof, and nothing else of the view changes", async () => {
    const { a, on } = expectRememberedAid("oversetMarkers", "text-aids");
    expect(on).toBe(false);
    setViewToggle(a, "oversetMarkers", true);
    expect(drawn(a, "paged.overlay.oversetMarkers", "preview")).toBe(false);
    // Back in Normal the remembered choice draws again.
    expect(drawn(a, "paged.overlay.oversetMarkers")).toBe(true);
    expect(getViewToggle(a, "oversetMarkers")).toBe(true);
    await expectHomeRow("oversetMarkers", "text-aids");
  });

  test("DL-C-view.hiddenCharacters — hidden characters are a remembered text aid", async () => {
    const { a, on } = expectRememberedAid("hiddenCharacters", "text-aids");
    expect(on).toBe(true);
    expect(drawn(a, "paged.overlay.hiddenCharacters")).toBe(true);
    await expectHomeRow("hiddenCharacters", "text-aids");
  });

  test("DL-C-view.nonprinting — nonprinting items are a screen choice: the view mode and the snapping do not move with it", async () => {
    const { a, on } = expectRememberedAid("nonprinting", "text-aids");
    expect(on).toBe(false);
    const prefs = viewPreferences(a);
    const snap = JSON.stringify(snapSettingsOf(a, prefs));
    setViewToggle(a, "nonprinting", true);
    expect(viewModeOf(a)).toBe("preview");
    expect(JSON.stringify(snapSettingsOf(a, prefs))).toBe(snap);
    await expectHomeRow("nonprinting", "text-aids");
  });

  test("DL-C-view.dataMarkers — the data binding markers are a remembered aid, hidden in a proof", async () => {
    const { a, on } = expectRememberedAid("dataMarkers", "text-aids");
    expect(on).toBe(true);
    expect(drawn(a, "paged.overlay.dataMarkers")).toBe(true);
    expect(drawn(a, "paged.overlay.dataMarkers", "preview")).toBe(false);
    await expectHomeRow("dataMarkers", "text-aids");
  });

  test("DL-C-view.constraints — the design constraints' glyphs are a remembered aid", async () => {
    const { a, on } = expectRememberedAid("constraints", "text-aids");
    expect(on).toBe(false);
    expect(drawn(a, "paged.overlay.constraints")).toBe(false);
    await expectHomeRow("constraints", "text-aids");
  });
});

describe("the configuration inventory: the session's view options", () => {
  test("DL-C-view.snapToPoints — point snapping is the session's and independent of the grid, pixel and smart guide targets", async () => {
    const a = expectSessionOption("snapToPoints", "snapping", "guides");
    expect(getViewToggle(a, "snapToPoints")).toBe(false);
    expect(getViewToggle(a, "snapToGrid")).toBe(false);
    expect(getViewToggle(a, "snapToPixel")).toBe(false);
    expect(getViewToggle(a, "smartGuides")).toBe(true);
    await expectHomeRow("snapToPoints", "snapping");
  });

  test("DL-C-view.outline — Outline is the effective renderer while on, and leaving it returns the preview it replaced", async () => {
    const a = expectSessionOption("outline", "page-display", "display");
    setViewToggle(a, "outline", false);
    setViewToggle(a, "overprintPreview", true);
    setViewToggle(a, "outline", true);
    expect(viewModeOf(a)).toBe("outline");
    setViewToggle(a, "outline", false);
    expect(viewModeOf(a)).toBe("overprintPreview");
    await expectHomeRow("outline", "page-display");
  });

  test("DL-C-view.overprintPreview — Overprint Preview names its renderer and turns Pixel Preview off", async () => {
    const a = expectSessionOption(
      "overprintPreview",
      "page-display",
      "display",
    );
    expect(viewModeOf(a)).toBe("overprintPreview");
    setViewToggle(a, "pixelPreview", true);
    expect(getViewToggle(a, "overprintPreview")).toBe(false);
    expect(viewModeOf(a)).toBe("pixelPreview");
    await expectHomeRow("overprintPreview", "page-display");
  });

  test("DL-C-view.pixelPreview — Pixel Preview names its renderer and turns Overprint Preview off", async () => {
    const a = expectSessionOption("pixelPreview", "pixel-preview", "display");
    expect(viewModeOf(a)).toBe("pixelPreview");
    setViewToggle(a, "overprintPreview", true);
    expect(getViewToggle(a, "pixelPreview")).toBe(false);
    await expectHomeRow("pixelPreview", "pixel-preview");
  });

  test("DL-C-view.pixelGrid — the pixel grid is the session's, apart from snapping to pixels", async () => {
    const a = expectSessionOption("pixelGrid", "pixel-preview", "guides");
    expect(getViewToggle(a, "pixelGrid")).toBe(false);
    expect(snapSettingsOf(a, viewPreferences(a)).pixel).toBe(false);
    await expectHomeRow("pixelGrid", "pixel-preview");
  });

  test("DL-C-view.snapToGrid — snapping to the document grid is the session's and does not show the grid", async () => {
    const a = expectSessionOption("snapToGrid", "grid", "guides");
    expect(snapSettingsOf(a, viewPreferences(a)).grid).toBe(true);
    expect(getViewToggle(a, "showGrid")).toBe(false);
    await expectHomeRow("snapToGrid", "grid");
  });

  test("DL-C-view.snapToPixel — pixel alignment is its own target, apart from point snapping", async () => {
    const a = expectSessionOption("snapToPixel", "pixel-preview", "guides");
    expect(snapSettingsOf(a, viewPreferences(a)).pixel).toBe(true);
    expect(getViewToggle(a, "snapToPoints")).toBe(true);
    setViewToggle(a, "snapToPoints", false);
    expect(snapSettingsOf(a, viewPreferences(a)).pixel).toBe(true);
    await expectHomeRow("snapToPixel", "pixel-preview");
  });

  test("DL-C-view.smartGuides — Smart guides are the session's; off, no alignment target is offered and the preferences stay", async () => {
    const a = expectSessionOption("smartGuides", "smart-guides", "guides");
    const snap = snapSettingsOf(a, viewPreferences(a));
    expect(snap.alignment).toBe(false);
    expect(snap.spacing).toBe(false);
    expect(viewPreferences(a).spacing).toBe(true);
    setViewToggle(a, "smartGuides", true);
    expect(snapSettingsOf(a, viewPreferences(a)).alignment).toBe(true);
    await expectHomeRow("smartGuides", "smart-guides");
  });

  test("DL-C-view.screenMode — the page display is the session's; a mode chosen in Settings is the one the editor shows, and Escape restores the chrome it had", async () => {
    expectEntry("view.screenMode", {
      storage: "memory",
      scope: "session",
      section: "page-display",
      resetGroup: "display",
      protected: false,
    });
    const sa = recordingStorage();
    const a = editorOn(sa);
    const b = editorOn(recordingStorage());
    const wrap =
      (scope: EditorScope) =>
      ({ children }: PropsWithChildren) => (
        <EditorScopeProvider scope={scope}>
          <ScreenModeProvider>{children}</ScreenModeProvider>
        </EditorScopeProvider>
      );
    const ha = renderHook(() => useScreenMode(), { wrapper: wrap(a) });
    const hb = renderHook(() => useScreenMode(), { wrapper: wrap(b) });
    act(() => ha.result.current.setScreenMode("presentation"));
    expect(ha.result.current.screenMode).toBe("presentation");
    expect(hb.result.current.screenMode).toBe("normal");
    expect(settingBinding("view.screenMode")!.get(a)).toBe("presentation");
    expect(sa.touched).toEqual([]);
    act(() => expectResetRestores(a, "view.screenMode", "display"));
    expect(ha.result.current.screenMode).toBe("normal");
    ha.unmount();
    hb.unmount();
    // The row: Bleed shows at once; Escape returns to Normal and the
    // editing aids draw again.
    const scope = mount();
    await open(scope, { page: "page-display" });
    const bleed = need(
      '[data-setting-row="view.screenMode"] [data-choice="bleed"]',
    );
    act(() => bleed.click());
    expect(settingBinding("view.screenMode")!.get(scope)).toBe("bleed");
    expect(overlayShown("paged.margin-guides", () => true, "bleed")).toBe(
      false,
    );
    key(bleed, "Escape");
    expect(settingBinding("view.screenMode")!.get(scope)).toBe("normal");
    expect(localStorage.length).toBe(0);
  });
});

describe("the configuration inventory: the formatting target", () => {
  const wrap =
    (scope: EditorScope) =>
    ({ children }: PropsWithChildren) => (
      <EditorScopeProvider scope={scope}>
        <FormattingAffectsProvider>{children}</FormattingAffectsProvider>
      </EditorScopeProvider>
    );

  test("DL-C-view.formattingAffects — text or container is the editor's working state: per editor, never stored, in no Settings page and no reset", () => {
    expectEntry("view.formattingAffects", {
      storage: "memory",
      scope: "session",
      section: null,
      resetGroup: null,
      protected: false,
    });
    const sa = recordingStorage();
    const a = editorOn(sa);
    const ha = renderHook(() => useFormattingAffects(), { wrapper: wrap(a) });
    const hb = renderHook(() => useFormattingAffects(), {
      wrapper: wrap(editorOn(recordingStorage())),
    });
    expect(ha.result.current.affects).toBe("container");
    act(() => ha.result.current.toggleAffects());
    expect(ha.result.current.affects).toBe("text");
    expect(hb.result.current.affects).toBe("container");
    expect(sa.touched).toEqual([]);
    expect(settingBinding("view.formattingAffects")).toBeUndefined();
    expectNoResetListed(a, "view.formattingAffects");
    expect(
      searchSettings(createStrings(), a, "fill target", null).some(
        (r) => r.id === "view.formattingAffects",
      ),
    ).toBe(false);
  });

  test("DL-C-view.activeWell — fill or stroke in front is the editor's working state: per editor, never stored, in no Settings page and no reset", () => {
    expectEntry("view.activeWell", {
      storage: "memory",
      scope: "session",
      section: null,
      resetGroup: null,
      protected: false,
    });
    const sa = recordingStorage();
    const a = editorOn(sa);
    const ha = renderHook(() => useFormattingAffects(), { wrapper: wrap(a) });
    const hb = renderHook(() => useFormattingAffects(), {
      wrapper: wrap(editorOn(recordingStorage())),
    });
    expect(ha.result.current.activeWell).toBe("fill");
    act(() => ha.result.current.setActiveWell("stroke"));
    expect(ha.result.current.activeWell).toBe("stroke");
    expect(hb.result.current.activeWell).toBe("fill");
    expect(sa.touched).toEqual([]);
    expect(settingBinding("view.activeWell")).toBeUndefined();
    expectNoResetListed(a, "view.activeWell");
  });
});
