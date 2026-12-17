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

// Object ▸ Effects ▸ Global light… opens the document's global-light form
// (angle + altitude, the two document-scope PropertyFields) in the shell's
// modal dialog. The command only opens it; the fields write through the
// object model, which the PropertyField tests own. Rendered in a DOM: the
// dialog portals, as every ModalDialog does.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { createElement } from "react";

import { covers } from "@paged-media/test-kit";

// The fields bind to the live document; stand them in with their props.
const shell = await import("@paged-media/shell");
mock.module("@paged-media/shell", () => ({
  ...shell,
  PropertyField: (p: { path: string; label: string }) =>
    createElement("span", { "data-field": p.path }, p.label),
}));
const { createCommandRegistry, routeAddress } = shell;
const { GLOBAL_LIGHT_COMMANDS, GLOBAL_LIGHT_MENU_ITEMS, GlobalLightDialog } =
  await import("../../../src/panels/appearance/global-light-dialog");

afterEach(cleanup);

const dialogs = () =>
  document.querySelectorAll<HTMLElement>("[data-global-light-dialog]");

describe("paged.effects.globalLight", () => {
  test("opens the dialog with the document's angle and altitude; the menu item points at it", async () => {
    covers("command:paged.effects.globalLight");
    const registry = createCommandRegistry(() => null);
    for (const c of GLOBAL_LIGHT_COMMANDS) registry.register(c);
    render(<GlobalLightDialog />);
    expect(dialogs()).toHaveLength(0);
    // Ungated: it works with no document state (the fields say so).
    expect(registry.get("paged.effects.globalLight")?.when).toBeUndefined();
    await act(() => registry.invoke("paged.effects.globalLight"));
    const dialog = dialogs()[0]!;
    // A named modal: the shell's dialog, labelled by its heading.
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const title = document.getElementById("global-light-title")!;
    expect(title.textContent).toBe("Global light");
    expect(
      document
        .getElementById(dialog.getAttribute("aria-labelledby")!)
        ?.contains(title),
    ).toBe(true);
    expect(
      dialog.querySelector('[data-field="documentGlobalLightAngle"]'),
    ).not.toBeNull();
    expect(
      dialog.querySelector('[data-field="documentGlobalLightAltitude"]'),
    ).not.toBeNull();
    // A second invoke keeps one dialog open.
    await act(() => registry.invoke("paged.effects.globalLight"));
    expect(dialogs()).toHaveLength(1);
    // Done closes it.
    await act(async () =>
      dialog.querySelector<HTMLElement>("[data-global-light-done]")!.click(),
    );
    expect(dialogs()).toHaveLength(0);
    expect(
      GLOBAL_LIGHT_MENU_ITEMS.map((m) => [routeAddress(m), m.command]),
    ).toEqual([["Object/Effects/Global light…", "paged.effects.globalLight"]]);
  });
});
