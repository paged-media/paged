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

// Setting `paged.cockpit.v1` (cockpit-persistence.ts): per workflow mode,
// the tabs of the workspace before Direct Layout and the active one. It is
// only read, once, when an editor has no arrangement yet
// (layout/direct/layout-store.ts); loading it touches no other key.

import { beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  loadCockpitStore,
  PANEL_RENAMES,
} from "../../src/cockpit/cockpit-persistence";
import { setChromeStorageScope } from "../../src/state/chrome-storage-scope";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { memoryStorage, type MemoryStorage } from "./memory-storage";

const KEY = "paged.cockpit.v1";

let ls: MemoryStorage;
let scope = createEditorScope();

beforeEach(() => {
  ls = memoryStorage();
  scope = createEditorScope();
  // The editor keeps its settings where its host says (state/storage.ts).
  setEditorStorage(scope, ls);
});

describe("setting paged.cockpit.v1", () => {
  test("default: nothing stored → an empty store (each mode starts from its slots)", () => {
    covers("setting:paged.cockpit.v1");
    expect(loadCockpitStore(scope)).toEqual({});
  });

  test("load reads its own key and deletes none, a `paged.layout.*` key included", () => {
    covers("setting:paged.cockpit.v1");
    ls.setItem("paged.layout.v2", "{}");
    ls.setItem("paged.theme", "light");
    ls.setItem(
      KEY,
      JSON.stringify({ data: { rightTabs: ["x"], activeTab: "x" } }),
    );
    expect(loadCockpitStore(scope)).toEqual({
      data: { rightTabs: ["x"], activeTab: "x" },
    });
    expect(ls.keys().sort()).toEqual([KEY, "paged.layout.v2", "paged.theme"]);
  });

  test("a panel that left the editor opens its replacement: renamed tabs merge, a dropped one goes (PM-0013, amendment 2)", () => {
    covers("setting:paged.cockpit.v1");
    const renames = scope.get(PANEL_RENAMES);
    renames.set("old.bindings", "new.workspace");
    renames.set("old.dataset", "new.workspace");
    renames.set("old.gone", null);
    ls.setItem(
      KEY,
      JSON.stringify({
        data: {
          rightTabs: ["old.bindings", "old.dataset", "kept"],
          activeTab: "old.dataset",
        },
        design: { rightTabs: ["old.gone", "kept"], activeTab: "old.gone" },
      }),
    );
    expect(loadCockpitStore(scope)).toEqual({
      data: {
        rightTabs: ["new.workspace", "kept"],
        activeTab: "new.workspace",
      },
      design: { rightTabs: ["kept"], activeTab: "kept" },
    });
  });

  test("the key is scoped per workspace (solo never reads the editor's)", () => {
    covers("setting:paged.cockpit.v1");
    const design = (id: string) => ({
      design: { rightTabs: [id], activeTab: id },
    });
    ls.setItem(KEY, JSON.stringify(design("editor")));
    ls.setItem(`${KEY}.solo.paged.draw`, JSON.stringify(design("draw")));
    expect(loadCockpitStore(scope)).toEqual(design("editor"));
    setChromeStorageScope(scope, ".solo.paged.draw");
    expect(loadCockpitStore(scope)).toEqual(design("draw"));
  });

  test("an unreadable blob loads as the empty store", () => {
    covers("setting:paged.cockpit.v1");
    for (const raw of ["{not json", "5", "null", '"text"', "true"]) {
      ls.setItem(KEY, raw);
      expect({ raw, store: loadCockpitStore(scope) }).toEqual({
        raw,
        store: {},
      });
    }
  });

  test("SH-101: a mode entry of the wrong shape is dropped, the others kept (ADR 247)", () => {
    covers("setting:paged.cockpit.v1");
    ls.setItem(
      KEY,
      JSON.stringify({
        design: { rightTabs: 5, activeTab: 7 },
        data: { rightTabs: ["x"], activeTab: "x" },
      }),
    );
    expect(loadCockpitStore(scope)).toEqual({
      data: { rightTabs: ["x"], activeTab: "x" },
    });
  });

  test("blocked storage: load is empty without throwing", () => {
    covers("setting:paged.cockpit.v1");
    const blocked = () => {
      throw new Error("SecurityError");
    };
    setEditorStorage(scope, {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
      keys: blocked,
    });
    expect(loadCockpitStore(scope)).toEqual({});
  });
});
