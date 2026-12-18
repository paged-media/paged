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

// Settings ▸ Editing aids and Inspect overlays (Direct Layout ST, the
// brief's 12.21 and 12.24), through the window as a user reaches them:
// an aid is a remembered choice the snapping and Proof view read, and
// the inspection overlays are a group of their own that hides without
// touching the aids or the publication's issues.

import { act } from "@testing-library/react";
import { describe, expect, test } from "bun:test";

import { AID_OVERLAYS, overlayShown } from "../../src/state/editing-aids";
import {
  activateIssue,
  publicationIssuesOf,
  setPublicationIssues,
  type PublicationIssue,
} from "../../src/state/publication-issues";
import { settingBinding } from "../../src/settings/bindings";
import { viewPreferences } from "../../src/state/view-preferences";
import { snapSettingsOf } from "../../src/state/view-settings-sync";
import {
  EDITING_AID_TOGGLES,
  getViewToggle,
  setViewToggle,
  type ViewToggle,
} from "../../src/state/view-toggles";
import { installSettingsHarness, mount, need, open } from "./settings-harness";

installSettingsHarness();

const control = (id: string) =>
  need<HTMLInputElement>(`[data-setting-control="${id}"]`);
const click = (el: HTMLElement) => act(() => el.click());

describe("Settings ▸ Editing aids and Inspect overlays", () => {
  test("DL-12.21 — hiding ruler guides stops guide snapping while grid snapping keeps its setting; after Proof view and back to Normal each remembered aid is as chosen", async () => {
    const scope = mount();
    act(() => setViewToggle(scope, "snapToGrid", true));
    const snap = () => snapSettingsOf(scope, viewPreferences(scope));
    expect([snap().guides, snap().grid]).toEqual([true, true]);

    // Settings ▸ Editing aids: hide Ruler guides.
    await open(scope, { page: "editing-aids" });
    expect(control("view.guides").checked).toBe(true);
    click(control("view.guides"));
    expect(getViewToggle(scope, "guides")).toBe(false);
    expect([snap().guides, snap().grid]).toEqual([false, true]);
    // Restore it, and make choices of the user's own.
    click(control("view.guides"));
    expect([snap().guides, snap().grid]).toEqual([true, true]);
    click(control("view.frameEdges"));
    click(control("view.baselineGrid"));
    const chosen = Object.fromEntries(
      EDITING_AID_TOGGLES.map((t) => [t, getViewToggle(scope, t)]),
    );
    expect(chosen).toMatchObject({
      guides: true,
      frameEdges: true,
      baselineGrid: true,
    });
    const record = localStorage.getItem("paged.view.editingAids");
    expect(record).not.toBeNull();

    // Proof view hides every aid; Normal shows each as remembered.
    const screen = settingBinding("view.screenMode")!;
    act(() => screen.set(scope, "preview"));
    const on = (t: ViewToggle) => getViewToggle(scope, t);
    for (const id of Object.keys(AID_OVERLAYS))
      expect({ id, shown: overlayShown(id, on, "preview") }).toEqual({
        id,
        shown: false,
      });
    act(() => screen.set(scope, "normal"));
    expect(
      Object.fromEntries(
        EDITING_AID_TOGGLES.map((t) => [t, getViewToggle(scope, t)]),
      ),
    ).toEqual(chosen);
    for (const [id, aid] of Object.entries(AID_OVERLAYS))
      expect({ id, shown: overlayShown(id, on, "normal") }).toEqual({
        id,
        shown: chosen[aid],
      });
    expect(localStorage.getItem("paged.view.editingAids")).toBe(record);
    expect([snap().guides, snap().grid]).toEqual([true, true]);
  });

  test("DL-12.24 — showing heading anchors and issue markers, then hiding all inspection overlays, leaves the remembered ruler guides and overset markers and the issue in Preflight", async () => {
    const scope = mount();
    // The user's remembered aids: ruler guides hidden, overset markers off.
    act(() => {
      setViewToggle(scope, "guides", false);
      setViewToggle(scope, "oversetMarkers", false);
    });
    const record = localStorage.getItem("paged.view.editingAids");
    const overset: PublicationIssue = {
      id: "overset:story-1",
      kind: "overset",
      severity: "error",
      label: "Overset text",
      pageId: "p1",
      pageIndex: 0,
    };
    act(() => {
      setPublicationIssues(scope, [overset]);
      activateIssue(scope, overset);
    });

    await open(scope, { page: "inspect" });
    click(control("view.headingAnchors"));
    click(control("view.issueMarkers"));
    expect(getViewToggle(scope, "headingAnchors")).toBe(true);
    expect(getViewToggle(scope, "issueMarkers")).toBe(true);
    click(need("[data-inspect-hide-all]"));
    expect(getViewToggle(scope, "headingAnchors")).toBe(false);
    expect(getViewToggle(scope, "issueMarkers")).toBe(false);
    expect(control("view.headingAnchors").checked).toBe(false);
    expect(control("view.issueMarkers").checked).toBe(false);

    // The aids are as remembered, and the issue still stands, still the
    // one the user went to.
    expect(getViewToggle(scope, "guides")).toBe(false);
    expect(getViewToggle(scope, "oversetMarkers")).toBe(false);
    expect(localStorage.getItem("paged.view.editingAids")).toBe(record);
    const issues = publicationIssuesOf(scope);
    expect(issues.issues).toEqual([overset]);
    expect(issues.active).toBe(overset.id);
  });
});
