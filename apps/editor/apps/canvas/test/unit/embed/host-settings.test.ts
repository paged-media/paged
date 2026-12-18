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

// An embedded editor's host policy from its config (the brief's 12.31;
// editor ADR 1253): the host's settings pass to the Settings directory's
// policy as they are, a host that saves manages saving, and a settings
// store that refuses a write is replaced by memory.

import { describe, expect, test } from "bun:test";

import { memoryStorage, noStorage } from "@paged-media/shell";

import {
  hostPolicyOf,
  settingsStorage,
  storageKeeps,
} from "../../../src/embed/host-settings";

const blocked = {
  getItem: () => null,
  setItem: () => {
    throw new DOMException("blocked", "SecurityError");
  },
  removeItem: () => {},
};

describe("the host policy of an embedded editor", () => {
  test("a store that refuses a write is replaced by memory, which promises nothing", () => {
    expect(storageKeeps(blocked)).toBe(false);
    const kept = settingsStorage(blocked);
    expect(kept).not.toBe(blocked);
    expect(kept.persistent).toBe(false);
    const memory = memoryStorage();
    expect(settingsStorage(memory)).toBe(memory);
    const none = noStorage();
    expect(settingsStorage(none)).toBe(none);
    expect(none.persistent).toBe(false);
  });

  test("the host's settings pass as they are; saving is the host's when it saves", () => {
    const provided = {
      "paged.units": { value: "mm" },
      "paged.locale": { locked: true },
    };
    expect(
      hostPolicyOf({
        settings: { provided, managed: ["sharing"], collaboration: true },
        hostSaves: true,
      }),
    ).toEqual({
      provided,
      managed: ["sharing", "saving"],
      collaboration: true,
    });
    expect(
      hostPolicyOf({ settings: { managed: ["saving"] }, hostSaves: true }),
    ).toEqual({ managed: ["saving"] });
    expect(hostPolicyOf({ hostSaves: false })).toEqual({});
  });
});
