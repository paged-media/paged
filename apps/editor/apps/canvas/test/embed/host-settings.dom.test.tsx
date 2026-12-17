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

// An embedded editor's Settings window (the brief's 12.31; editor ADR 1253
// over the Settings directory's host policy): `createEditor` fills the
// shell's policy from its config. A browser store that refuses a write
// makes the window say changes last for this session; the host's values
// show as the host's and are applied; a host that saves manages saving;
// a withheld export closes the window's export route as it closes every
// other door.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  openSettings,
  setHostSettingsPolicy,
  settingBinding,
  type StorageAdapter,
} from "@paged-media/shell";

import { hostPolicyOf, settingsStorage } from "../../src/embed/host-settings";
import { permissionDenials } from "../../src/embed/permissions";
import { mountShell, settle } from "./shell-fixture";
import { disposeClients } from "./template-fixture";

afterEach(() => {
  cleanup();
  disposeClients();
});

/** A sandboxed frame's `localStorage`: reads nothing, refuses writes. */
const blocked: StorageAdapter = {
  getItem: () => null,
  setItem: () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  },
  removeItem: () => {},
};

describe("an embedded editor's Settings window", () => {
  test("blocked storage is session-only, the host's values are the host's, the host saves, and a withheld export has no route", async () => {
    const storage = settingsStorage(blocked);
    expect(storage.persistent).toBe(false);
    const m = await mountShell([], {
      storage,
      before: (scope) =>
        setHostSettingsPolicy(
          scope,
          hostPolicyOf({
            settings: {
              provided: {
                "paged.units": { value: "mm" },
                "paged.contrast": { value: "more", locked: true },
              },
              collaboration: false,
            },
            hostSaves: true,
          }),
        ),
    });
    await act(async () => {
      m.registries.features.deny?.(
        permissionDenials({ export: false }).denials,
      );
    });
    // The host's values are applied.
    expect(settingBinding("paged.units")!.get(m.scope)).toBe("mm");
    expect(settingBinding("paged.contrast")!.get(m.scope)).toBe("more");

    await act(async () => openSettings(m.scope, { page: "embedded" }));
    await settle();
    const dialog = document.querySelector<HTMLElement>(
      "[data-settings-dialog]",
    )!;
    expect(dialog).not.toBeNull();
    // Session-only, said once near the settings' scope.
    expect(
      dialog
        .querySelector("[data-settings-storage]")
        ?.getAttribute("data-settings-storage"),
    ).toBe("session");
    expect(
      dialog.querySelectorAll("[data-settings-session-only]"),
    ).toHaveLength(1);
    // Each value the host provides, with its origin.
    for (const id of ["paged.units", "paged.contrast"])
      expect(
        dialog.querySelector(`[data-host-provided="${id}"]`)?.textContent,
      ).toContain("Provided by the host");
    expect(dialog.textContent).toContain("The host saves the document.");

    // A row the host provides offers no control.
    await act(async () => openSettings(m.scope, { page: "density" }));
    await settle();
    const contrast = dialog.querySelector(
      '[data-setting-row="paged.contrast"]',
    )!;
    expect(contrast.getAttribute("data-host-locked")).toBe("true");
    expect(contrast.textContent).toContain("Provided by the host");

    // The export the host withholds is not offered as a way to hand the
    // publication on; saving a copy still is.
    await act(async () => openSettings(m.scope, { page: "collaboration" }));
    await settle();
    expect(
      dialog.querySelector('[data-collab-route="paged.file.exportPdf"]'),
    ).toBeNull();
    expect(
      dialog.querySelector('[data-collab-route="paged.file.savePaged"]'),
    ).not.toBeNull();
    m.unmount();
  });

  test("an editor whose storage keeps its writes promises persistence, and names no host values", async () => {
    const m = await mountShell([], {
      storage: settingsStorage(localStorage),
      before: (scope) =>
        setHostSettingsPolicy(scope, hostPolicyOf({ hostSaves: false })),
    });
    await act(async () => openSettings(m.scope, { page: "embedded" }));
    await settle();
    const dialog = document.querySelector<HTMLElement>(
      "[data-settings-dialog]",
    )!;
    expect(
      dialog
        .querySelector("[data-settings-storage]")
        ?.getAttribute("data-settings-storage"),
    ).toBe("persistent");
    expect(dialog.querySelector("[data-host-provides]")).toBeNull();
    expect(dialog.textContent).not.toContain("The host saves the document.");
    // Nothing withheld: the export is offered.
    await act(async () => openSettings(m.scope, { page: "collaboration" }));
    await settle();
    expect(
      dialog.querySelector('[data-collab-route="paged.file.exportPdf"]'),
    ).not.toBeNull();
    m.unmount();
  });
});
