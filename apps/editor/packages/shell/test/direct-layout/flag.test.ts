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

// The Direct Layout flag (layout/direct/flag.ts, editor ADR 1251; plan
// W0.5): the profile's `chrome:workspace.directLayout` decides in every
// build; a preview build (development, test) also honours
// `?workspace=direct` and the stored Settings toggle
// `paged.workspace.directLayout`; a production build ignores both.

import { beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  chooseDirectLayout,
  DIRECT_LAYOUT_FEATURE,
  directLayoutChosen,
  directLayoutRequest,
  directLayoutSetting,
  isDirectLayout,
  profileDirectLayout,
  setDirectLayoutSetting,
  urlAsksForDirectLayout,
} from "../../src/layout/direct/flag";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { memoryStorage, type MemoryStorage } from "../settings/memory-storage";

const SETTING = "paged.workspace.directLayout";

let ls: MemoryStorage;
let scope = createEditorScope();
beforeEach(() => {
  ls = memoryStorage();
  scope = createEditorScope();
  setEditorStorage(scope, ls);
});

describe("which body mounts", () => {
  const rows: [string, Parameters<typeof directLayoutChosen>[0], boolean][] = [
    [
      "default",
      { profile: undefined, preview: true, url: false, stored: false },
      false,
    ],
    [
      "preview + URL",
      { profile: undefined, preview: true, url: true, stored: false },
      true,
    ],
    [
      "preview + stored toggle",
      { profile: undefined, preview: true, url: false, stored: true },
      true,
    ],
    [
      "production + URL",
      { profile: undefined, preview: false, url: true, stored: false },
      false,
    ],
    [
      "production + stored toggle",
      { profile: undefined, preview: false, url: false, stored: true },
      false,
    ],
    [
      "production + profile",
      { profile: true, preview: false, url: false, stored: false },
      true,
    ],
    [
      "profile false beats URL and toggle",
      { profile: false, preview: true, url: true, stored: true },
      false,
    ],
  ];
  for (const [name, inputs, expected] of rows)
    test(name, () => expect(directLayoutChosen(inputs)).toBe(expected));
});

describe("the request's parts", () => {
  test("only ?workspace=direct asks", () => {
    covers("setting:url.workspace");
    expect(urlAsksForDirectLayout("?workspace=direct")).toBe(true);
    expect(urlAsksForDirectLayout("?profile=x&workspace=direct")).toBe(true);
    expect(urlAsksForDirectLayout("?workspace=cockpit")).toBe(false);
    expect(urlAsksForDirectLayout("")).toBe(false);
  });

  test("a page's URL counts only without a host profile", () => {
    const search = "?workspace=direct";
    expect(
      directLayoutRequest({ preview: true, search, hostProfile: false }),
    ).toEqual({ preview: true, url: true });
    expect(
      directLayoutRequest({ preview: true, search, hostProfile: true }),
    ).toEqual({ preview: true, url: false });
    expect(
      directLayoutRequest({ preview: false, search, hostProfile: false }),
    ).toEqual({ preview: false, url: true });
  });

  test("only the profile's exact key counts, never a glob", () => {
    expect(DIRECT_LAYOUT_FEATURE).toBe("chrome:workspace.directLayout");
    expect(profileDirectLayout({ [DIRECT_LAYOUT_FEATURE]: true })).toBe(true);
    expect(profileDirectLayout({ [DIRECT_LAYOUT_FEATURE]: false })).toBe(false);
    expect(profileDirectLayout({ "chrome:*": true })).toBeUndefined();
    expect(profileDirectLayout(undefined)).toBeUndefined();
  });
});

describe("setting paged.workspace.directLayout", () => {
  test("default: off", () => {
    covers("setting:paged.workspace.directLayout");
    expect(directLayoutSetting(scope)).toBe(false);
    expect(ls.getItem(SETTING)).toBeNull();
  });

  test("the toggle is stored per editor and read at the next start", () => {
    covers("setting:paged.workspace.directLayout");
    setDirectLayoutSetting(scope, true);
    expect(ls.getItem(SETTING)).toBe("on");
    const next = createEditorScope();
    setEditorStorage(next, ls);
    expect(chooseDirectLayout(next, {}, { preview: true })).toBe(true);
    expect(isDirectLayout(next)).toBe(true);
    // A production build ignores it.
    const prod = createEditorScope();
    setEditorStorage(prod, ls);
    expect(chooseDirectLayout(prod, {}, { preview: false })).toBe(false);
    expect(isDirectLayout(prod)).toBe(false);
    setDirectLayoutSetting(scope, false);
    expect(ls.getItem(SETTING)).toBe("off");
  });
});
