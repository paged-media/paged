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

// Setting `paged.cockpit.docks.v1` (cockpit-persistence.ts): per workflow
// mode, the widths the docks of the workspace before Direct Layout were
// dragged to. Only read, once, beside `paged.cockpit.v1`
// (layout/direct/layout-store.ts), and scoped per workspace like it.

import { beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { loadDockStore } from "../../src/cockpit/cockpit-persistence";
import { setChromeStorageScope } from "../../src/state/chrome-storage-scope";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { memoryStorage, type MemoryStorage } from "./memory-storage";

const KEY = "paged.cockpit.docks.v1";

let ls: MemoryStorage;
let scope = createEditorScope();

beforeEach(() => {
  ls = memoryStorage();
  scope = createEditorScope();
  setEditorStorage(scope, ls);
});

describe("setting paged.cockpit.docks.v1", () => {
  test("default: nothing stored → every dock at its default width", () => {
    covers("setting:paged.cockpit.docks.v1");
    expect(loadDockStore(scope)).toEqual({});
  });

  test("a mode's widths load, per workspace (solo never reads the editor's)", () => {
    covers("setting:paged.cockpit.docks.v1");
    ls.setItem(
      KEY,
      JSON.stringify({
        design: { right: 400, left: 300 },
        prepress: { leftPinned: true },
      }),
    );
    ls.setItem(
      `${KEY}.solo.paged.draw`,
      JSON.stringify({ design: { right: 260 } }),
    );
    expect(loadDockStore(scope)).toEqual({
      design: { right: 400, left: 300 },
      prepress: { leftPinned: true },
    });
    setChromeStorageScope(scope, ".solo.paged.draw");
    expect(loadDockStore(scope)).toEqual({ design: { right: 260 } });
  });

  test("a field of the wrong type is dropped, the rest kept", () => {
    covers("setting:paged.cockpit.docks.v1");
    ls.setItem(
      KEY,
      JSON.stringify({
        design: { right: "wide", left: 280, leftPinned: "yes" },
        export: 7,
      }),
    );
    expect(loadDockStore(scope)).toEqual({ design: { left: 280 } });
    ls.setItem(KEY, "{not json");
    expect(loadDockStore(scope)).toEqual({});
  });

  test("blocked storage degrades to the defaults without throwing", () => {
    covers("setting:paged.cockpit.docks.v1");
    setEditorStorage(scope, {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {},
      removeItem() {},
    });
    expect(loadDockStore(scope)).toEqual({});
  });
});
