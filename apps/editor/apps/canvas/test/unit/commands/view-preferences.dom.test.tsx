/*
 * This file is part of paged (https://paged.media).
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

// View ▸ Guides & grid preferences… opens its dialog (editor ADR 287) in
// the shell's modal dialog: the grid's spacing, subdivisions, colour and
// stacking and the smart guides' options, each showing the stored
// preference. Rendered in a DOM: the dialog portals, as every ModalDialog
// does.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";
import {
  createCommandRegistry,
  createEditorScope,
  EditorScopeProvider,
  setViewPreferences,
  routeAddress,
} from "@paged-media/shell";

import {
  openViewPreferences,
  ViewPreferencesDialog,
} from "../../../src/panels/view/view-preferences-dialog";
import {
  buildViewCommands,
  VIEW_MENU_ITEMS,
} from "../../../src/commands/view-commands";
import { memoryStorage } from "../settings/memory-storage";

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

const dialogs = () =>
  document.querySelectorAll<HTMLElement>("[data-view-preferences-dialog]");
const pref = (dialog: HTMLElement, key: string) =>
  dialog.querySelector<HTMLInputElement>(`[data-view-pref="${key}"]`);

describe("paged.view.guidesAndGridPreferences", () => {
  test("opens the dialog with the stored preferences; the menu row points at it", async () => {
    covers(
      "command:paged.view.guidesAndGridPreferences",
      "menu:View/Grids and snapping/Guides and grid preferences…",
      "setting:paged.viewPreferences",
    );
    stubGlobal("localStorage", memoryStorage());
    const scope = createEditorScope();
    setViewPreferences(scope, { gridSubdivisions: 4, gridColor: "#336699" });
    const registry = createCommandRegistry(() => ({ scope }) as never);
    for (const c of buildViewCommands({
      rotateView: () => {},
      resetRotation: () => {},
      openPreferences: () => openViewPreferences(scope),
    }))
      registry.register(c);
    render(
      <EditorScopeProvider scope={scope}>
        <ViewPreferencesDialog />
      </EditorScopeProvider>,
    );
    expect(dialogs()).toHaveLength(0);
    await act(() => registry.invoke("paged.view.guidesAndGridPreferences"));
    const dialog = dialogs()[0]!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById("view-preferences-title")?.textContent).toBe(
      "Guides & grid",
    );
    expect(pref(dialog, "gridSubdivisions")?.value).toBe("4");
    expect(pref(dialog, "gridColor")?.value).toBe("#336699");
    for (const key of [
      "gridEvery",
      "gridsInBack",
      "angleGuides",
      "customAngle",
      "spacing",
      "rotateSnap",
      "intersections",
      "measurementLabels",
      "tolerancePx",
    ])
      expect(pref(dialog, key)).not.toBeNull();
    // Done closes it.
    await act(async () =>
      dialog
        .querySelector<HTMLElement>("[data-view-preferences-done]")!
        .click(),
    );
    expect(dialogs()).toHaveLength(0);
    expect(
      routeAddress(
        VIEW_MENU_ITEMS.find(
          (m) => m.command === "paged.view.guidesAndGridPreferences",
        )!,
      ),
    ).toBe("View/Grids and snapping/Guides and grid preferences…");
  });
});
