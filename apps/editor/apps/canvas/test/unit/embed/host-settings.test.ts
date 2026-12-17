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

// The host's settings as the Settings directory reads them (the brief's
// 12.31; editor ADR 1253): whether the user's changes outlive this editor,
// which values are the host's, and who saves the document.

import { describe, expect, test } from "bun:test";

import { memoryStorage, noStorage } from "@paged-media/shell";

import {
  hostSettingsPolicy,
  storageKeeps,
} from "../../../src/embed/host-settings";

const blocked = {
  getItem: () => null,
  setItem: () => {
    throw new DOMException("blocked", "SecurityError");
  },
  removeItem: () => {},
};

describe("the host settings policy", () => {
  test("memory, none and a blocked browser storage keep nothing past this editor", () => {
    expect(
      hostSettingsPolicy({
        storage: memoryStorage(),
        storageKind: "memory",
        hostSaves: false,
      }).persistent,
    ).toBe(false);
    expect(
      hostSettingsPolicy({
        storage: noStorage(),
        storageKind: "none",
        hostSaves: false,
      }).persistent,
    ).toBe(false);
    expect(storageKeeps(blocked)).toBe(false);
    expect(
      hostSettingsPolicy({
        storage: blocked,
        storageKind: "local",
        hostSaves: false,
      }).persistent,
    ).toBe(false);
    expect(
      hostSettingsPolicy({
        storage: memoryStorage(),
        storageKind: "host",
        hostSaves: false,
      }).persistent,
    ).toBe(true);
  });

  test("the host's values are kept as given; anything but a plain value is dropped; saving is the host's when it saves", () => {
    const policy = hostSettingsPolicy({
      storage: memoryStorage(),
      storageKind: "memory",
      settings: {
        values: {
          "units.geometry": "in",
          "grid.interval": 9,
          "interface.directLayout": true,
          broken: { nested: 1 } as never,
        },
      },
      hostSaves: true,
    });
    expect(policy).toEqual({
      persistent: false,
      provided: {
        "units.geometry": "in",
        "grid.interval": 9,
        "interface.directLayout": true,
      },
      saving: "host",
    });
  });
});
