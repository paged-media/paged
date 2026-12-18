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

// The shell's stored choices in the configuration inventory (Direct Layout
// ST, the brief's ch34), one test each: kept under its key in the editor's
// own storage (a recording adapter here, never the page's storage), its
// scope as the Settings row says it, the reset that restores it and what
// a reset leaves alone, and the behaviour chapter 34 gives it.

import { act, render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";

import { setChromeStorageScope } from "../../src/state/chrome-storage-scope";
import type { EditorScope } from "../../src/state/editor-scope";
import {
  useWorkflowMode,
  WorkflowModeProvider,
} from "../../src/state/workflow-mode-context";
import { useWorkflowModes } from "../../src/shell/registration/useWorkflowModes";
import {
  isAdaptiveWorkspace,
  setAdaptiveWorkspace,
  workspaceClassOf,
} from "../../src/cockpit/workspace-class";
import {
  readLastUsed,
  TOOL_RAIL_LAST_USED_SETTING,
  writeLastUsed,
} from "../../src/chrome/rail/model";
import {
  loadPdfForm,
  PDF_FORM_DEFAULTS,
  storePdfForm,
} from "../../src/chrome/export-pdf/options";
import { NEW_DOCUMENT_SETTING } from "../../src/chrome/NewDocumentDialog";
import {
  getViewToggle,
  setViewToggle,
  EDITING_AID_TOGGLES,
} from "../../src/state/view-toggles";
import { isProofMode } from "../../src/state/editing-aids";
import { settingBinding } from "../../src/settings/bindings";
import { planReset } from "../../src/settings/reset";
import type { ModeContribution } from "../../src/registries/mode";
import type { ToolGroupId } from "../../src/registries/tool";
import {
  editorOn,
  expectEntry,
  expectResetRestores,
  recordingStorage,
} from "./config-contract";
import {
  Editor,
  installSettingsHarness,
  mount,
  need,
  open,
} from "./settings-harness";

installSettingsHarness();

/** The Stored choices row of `id`: its owner and its named reset. */
async function storedRow(scope: EditorScope, id: string) {
  await open(scope, { page: "stored" });
  const row = need(`[data-setting-row="${id}"]`);
  return {
    owner: row.querySelector("[data-setting-owner]")!.textContent,
    reset: need(`[data-reset-choice="${id}"]`),
  };
}

const MODES: ModeContribution[] = [
  { id: "design", title: "Design", icon: "ui-grid", order: 1 },
  { id: "data", title: "Data", icon: "ui-grid", order: 2 },
];

function ModeProbe() {
  useWorkflowModes(MODES);
  const { mode, setMode } = useWorkflowMode();
  return (
    <button
      type="button"
      data-mode={mode}
      onClick={() => setMode(mode === "data" ? "design" : "data")}
    />
  );
}

describe("the configuration inventory: stored choices of the shell", () => {
  test("DL-C-paged.workflowMode — the workspace is kept per workspace in the editor's storage, a stored one this editor lacks restores an allowed one, and the workspace reset returns to Design", async () => {
    expectEntry("paged.workflowMode", {
      storage: "localStorage",
      scope: "workspace",
      section: "stored",
      resetGroup: "workspace",
      protected: false,
      key: "paged.workflowMode",
    });
    // A mode this editor does not register: the first registered instead.
    const sa = recordingStorage({ "paged.workflowMode": "prepress" });
    const a = editorOn(sa);
    render(
      <Editor scope={a}>
        <WorkflowModeProvider>
          <ModeProbe />
        </WorkflowModeProvider>
      </Editor>,
    );
    const probe = () => need("[data-mode]");
    expect(probe().getAttribute("data-mode")).toBe("design");
    act(() => probe().click());
    expect(probe().getAttribute("data-mode")).toBe("data");
    expect(sa.data.get("paged.workflowMode")).toBe("data");
    expect(localStorage.length).toBe(0);
    // Its row: this workspace's, and named in the workspace reset.
    const row = await storedRow(a, "paged.workflowMode");
    expect(row.owner).toBe("This workspace");
    act(() => need("[data-settings-done]").click());
    act(() => expectResetRestores(a, "paged.workflowMode", "workspace"));
    expect(sa.data.has("paged.workflowMode")).toBe(false);
    expect(probe().getAttribute("data-mode")).toBe("design");
    // A solo workspace keeps its own key in the same storage.
    const solo = editorOn(sa);
    setChromeStorageScope(solo, ".solo.paged.draw");
    settingBinding("paged.workflowMode")!.set(solo, "data");
    expect(sa.data.get("paged.workflowMode.solo.paged.draw")).toBe("data");
    expect(sa.data.has("paged.workflowMode")).toBe(false);
  });

  test("DL-C-paged.adaptiveWorkspace — adapting to the width is the workspace's preference in the editor's storage; an automatic collapse is computed from the width and never stored as a closure", () => {
    expectEntry("paged.adaptiveWorkspace", {
      storage: "localStorage",
      scope: "workspace",
      section: "workspace-behavior",
      resetGroup: "workspace",
      protected: false,
      key: "paged.adaptiveWorkspace",
    });
    const sa = recordingStorage();
    const a = editorOn(sa);
    const b = editorOn(recordingStorage());
    expect(isAdaptiveWorkspace(a)).toBe(true);
    // Narrow: the docks give way, by computation only.
    expect(workspaceClassOf(900)).toBe("narrow");
    expect(sa.touched).toEqual([]);
    setAdaptiveWorkspace(a, false);
    expect(isAdaptiveWorkspace(b)).toBe(true);
    expect(sa.touched).toEqual(["paged.adaptiveWorkspace"]);
    expect(sa.data.get("paged.adaptiveWorkspace")).toBe("off");
    // Nothing of the arrangement was written: no dock is "closed".
    expect(sa.touched.filter((k) => k.startsWith("paged.cockpit")).length).toBe(
      0,
    );
    expect(isAdaptiveWorkspace(editorOn(sa))).toBe(false);
    expectResetRestores(a, "paged.adaptiveWorkspace", "workspace");
    expect(isAdaptiveWorkspace(a)).toBe(true);
    expect(sa.data.has("paged.adaptiveWorkspace")).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  test("DL-C-paged.toolRail.lastUsed — each group's face is kept in the editor's storage, a stale face is refused, and Stored choices resets the faces alone", async () => {
    expectEntry("paged.toolRail.lastUsed", {
      storage: "localStorage",
      scope: "workspace",
      section: "stored",
      resetGroup: "stored",
      protected: false,
      key: "paged.toolRail.lastUsed",
    });
    const sa = recordingStorage({
      "paged.toolRail.lastUsed": '{"t.shape":"t.shape.oval","t.pen":42}',
    });
    const a = editorOn(sa);
    // A face that is not a tool id is refused; the other is kept.
    expect(readLastUsed(a)).toEqual({ "t.shape": "t.shape.oval" } as Record<
      ToolGroupId,
      string
    >);
    writeLastUsed(a, { "t.shape": "t.shape.rect" } as Record<
      ToolGroupId,
      string
    >);
    expect(new Set(sa.touched)).toEqual(new Set(["paged.toolRail.lastUsed"]));
    expect(readLastUsed(editorOn(recordingStorage()))).toEqual(
      {} as Record<ToolGroupId, string>,
    );
    expectResetRestores(a, "paged.toolRail.lastUsed", "stored");
    expect(sa.data.has("paged.toolRail.lastUsed")).toBe(false);
    // The row, through the window: this workspace's, reset by name, and
    // the workspace itself is not touched.
    localStorage.setItem("paged.toolRail.lastUsed", '{"t.shape":"t.x"}');
    localStorage.setItem("paged.workflowMode", "data");
    const scope = mount();
    const row = await storedRow(scope, "paged.toolRail.lastUsed");
    expect(row.owner).toBe("This workspace");
    act(() => row.reset.click());
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.toolRail.lastUsed")).toBeNull();
    expect(TOOL_RAIL_LAST_USED_SETTING.stored(scope)).toBe(false);
    expect(localStorage.getItem("paged.workflowMode")).toBe("data");
  });

  test("the PDF choices are this browser's, kept in the editor's storage apart from the presets, and the stored-choices reset returns the defaults", async () => {
    expectEntry("paged.exportPdf.options.v1", {
      storage: "localStorage",
      scope: "app",
      section: "stored",
      resetGroup: "stored",
      protected: false,
      key: "paged.exportPdf.options.v1",
    });
    const presets = '[{"name":"A4 print","options":{}}]';
    const sa = recordingStorage({ "paged.exportPdf.presets.v1": presets });
    const a = editorOn(sa);
    storePdfForm(a, { ...PDF_FORM_DEFAULTS, cropMarks: true, bleedPt: "9" });
    expect(new Set(sa.touched)).toEqual(
      new Set(["paged.exportPdf.options.v1"]),
    );
    expect(loadPdfForm(editorOn(sa)).cropMarks).toBe(true);
    expect(loadPdfForm(editorOn(recordingStorage())).cropMarks).toBe(false);
    expectResetRestores(a, "paged.exportPdf.options.v1", "stored");
    expect(loadPdfForm(a)).toEqual(PDF_FORM_DEFAULTS);
    // The presets are user data: no reset names them, and they stay.
    expect(planReset(a, "all").keys).not.toContain(
      "paged.exportPdf.presets.v1",
    );
    expect(sa.data.get("paged.exportPdf.presets.v1")).toBe(presets);
    expect(localStorage.length).toBe(0);
    const scope = mount();
    storePdfForm(scope, { ...PDF_FORM_DEFAULTS, tagged: true });
    expect((await storedRow(scope, "paged.exportPdf.options.v1")).owner).toBe(
      "This browser",
    );
  });

  test("DL-C-paged.newDocument.v1 — the last setup is this browser's, kept in the editor's storage only when it validates, and the stored-choices reset forgets it", async () => {
    expectEntry("paged.newDocument.v1", {
      storage: "localStorage",
      scope: "app",
      section: "stored",
      resetGroup: "stored",
      protected: false,
      key: "paged.newDocument.v1",
    });
    // A stored value that is not a record is refused on read.
    const bad = editorOn(recordingStorage({ "paged.newDocument.v1": "[1,2]" }));
    expect(NEW_DOCUMENT_SETTING.stored(bad)).toBe(false);
    const sa = recordingStorage();
    const a = editorOn(sa);
    NEW_DOCUMENT_SETTING.write(a, { preset: "a4", pages: 4 });
    expect(new Set(sa.touched)).toEqual(new Set(["paged.newDocument.v1"]));
    expect(NEW_DOCUMENT_SETTING.read(editorOn(sa))).toEqual({
      preset: "a4",
      pages: 4,
    });
    expectResetRestores(a, "paged.newDocument.v1", "stored");
    expect(sa.data.has("paged.newDocument.v1")).toBe(false);
    expect(localStorage.length).toBe(0);
    localStorage.setItem("paged.newDocument.v1", '{"preset":"letter"}');
    const scope = mount();
    const row = await storedRow(scope, "paged.newDocument.v1");
    expect(row.owner).toBe("This browser");
    act(() => row.reset.click());
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.newDocument.v1")).toBeNull();
  });

  test("DL-C-paged.view.editingAids — the aids are remembered one by one in the editor's storage, a proof leaves each choice, and the aids reset forgets the record", () => {
    expectEntry("paged.view.editingAids", {
      storage: "localStorage",
      scope: "app",
      section: null,
      resetGroup: "aids",
      protected: false,
      key: "paged.view.editingAids",
    });
    const sa = recordingStorage({
      "paged.view.editingAids": '{"guides":false,"frameEdges":"yes"}',
    });
    const a = editorOn(sa);
    // Field by field: the boolean is taken, the text is not.
    expect(getViewToggle(a, "guides")).toBe(false);
    expect(getViewToggle(a, "frameEdges")).toBe(false);
    setViewToggle(a, "baselineGrid", true);
    expect(new Set(sa.touched)).toEqual(new Set(["paged.view.editingAids"]));
    // Proof view and back: each aid's choice is still the user's.
    const before = EDITING_AID_TOGGLES.map((t) => getViewToggle(a, t));
    const screen = settingBinding("view.screenMode")!;
    screen.set(a, "preview");
    expect(isProofMode(screen.get(a) as "preview")).toBe(true);
    screen.set(a, "normal");
    expect(EDITING_AID_TOGGLES.map((t) => getViewToggle(a, t))).toEqual(before);
    const next = editorOn(sa);
    expect(getViewToggle(next, "guides")).toBe(false);
    expect(getViewToggle(next, "baselineGrid")).toBe(true);
    // The aids reset names the key and forgets it.
    expect(planReset(a, "aids").keys).toContain("paged.view.editingAids");
    expectResetRestores(a, "paged.view.editingAids", "aids");
    expect(sa.data.has("paged.view.editingAids")).toBe(false);
    expect(getViewToggle(a, "guides")).toBe(true);
    expect(getViewToggle(a, "baselineGrid")).toBe(false);
    expect(localStorage.length).toBe(0);
  });
});
