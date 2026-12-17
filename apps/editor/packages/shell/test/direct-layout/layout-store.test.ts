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

// Setting `paged.layout.v2` (layout/direct/layout-store.ts, editor ADR
// 1251): the Direct Layout arrangement in the editor's StorageAdapter,
// scoped like the cockpit's blobs. The cockpit's v1 blobs are migrated on
// a copy and never written or deleted; a storage that refuses a read or a
// write is reported, and the arrangement stays for the session.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { setChromeStorageScope } from "../../src/state/chrome-storage-scope";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage, type StorageAdapter } from "../../src/state/storage";
import {
  closeTab,
  defaultLayout,
  locate,
  updateWorkspace,
  workspaceOf,
} from "../../src/layout/direct/layout-model";
import { loadLayout, saveLayout } from "../../src/layout/direct/layout-store";
import { memoryStorage, type MemoryStorage } from "../settings/memory-storage";

const KEY = "paged.layout.v2";
const V1 = "paged.cockpit.v1";
const DOCKS_V1 = "paged.cockpit.docks.v1";
const DEBOUNCE_MS = 300;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let ls: MemoryStorage;
let scope = createEditorScope();

beforeEach(() => {
  ls = memoryStorage();
  scope = createEditorScope();
  setEditorStorage(scope, ls);
});
afterEach(() => wait(DEBOUNCE_MS + 20));

describe("setting paged.layout.v2", () => {
  test("default: nothing stored → the brief's arrangement", () => {
    covers("setting:paged.layout.v2");
    const loaded = loadLayout(scope);
    expect(loaded.source).toBe("default");
    expect(loaded.failed).toBe(false);
    expect(loaded.layout).toEqual(defaultLayout());
  });

  test("the cockpit's blobs are migrated on a copy and left as they were", async () => {
    covers("setting:paged.layout.v2");
    const cockpit = JSON.stringify({
      design: {
        rightTabs: ["paged.properties"],
        activeTab: "paged.properties",
      },
    });
    const docks = JSON.stringify({ design: { right: 380 } });
    ls.setItem(V1, cockpit);
    ls.setItem(DOCKS_V1, docks);
    const loaded = loadLayout(scope);
    expect(loaded.source).toBe("migrated");
    const ws = workspaceOf(loaded.layout, "design");
    expect(locate(ws, "paged.properties")?.group.active).toBe(
      "paged.properties",
    );
    expect(ws.docks.right?.width).toBe(380);
    saveLayout(scope, loaded.layout, () => {});
    await wait(DEBOUNCE_MS + 30);
    expect(ls.getItem(V1)).toBe(cockpit);
    expect(ls.getItem(DOCKS_V1)).toBe(docks);
    expect(JSON.parse(ls.getItem(KEY)!).schemaVersion).toBe(2);
    // The next start reads v2.
    expect(loadLayout(scope).source).toBe("stored");
  });

  test("DL-C-paged.cockpit.v1 — saved groups migrate by panel id; the v1 blob stays", async () => {
    covers("setting:paged.layout.v2");
    // Two modes' right-dock tabs: ids with a home in the brief's groups
    // stay there, the rest (an unregistered plugin's too) keep their order
    // in one restored group, and each mode's active tab is raised.
    const cockpit = JSON.stringify({
      design: {
        rightTabs: ["paged.stroke", "paged.properties", "media.example.gone"],
        activeTab: "paged.stroke",
      },
      content: { rightTabs: ["paged.stories"], activeTab: "paged.stories" },
    });
    ls.setItem(V1, cockpit);
    const { layout, source } = loadLayout(scope);
    expect(source).toBe("migrated");
    const design = workspaceOf(layout, "design");
    expect(locate(design, "paged.stroke")?.group.id).toBe("right.swatches");
    expect(locate(design, "paged.stroke")?.group.active).toBe("paged.stroke");
    const restored = locate(design, "paged.properties")!.group;
    expect(restored.tabs.map((t) => t.id)).toEqual([
      "paged.properties",
      "media.example.gone",
    ]);
    const content = workspaceOf(layout, "content");
    expect(locate(content, "paged.stories")?.group.active).toBe(
      "paged.stories",
    );
    saveLayout(scope, layout, () => {});
    await wait(DEBOUNCE_MS + 30);
    expect(ls.getItem(V1)).toBe(cockpit);
  });

  test("DL-C-paged.cockpit.docks.v1 — tab positions and dock sizes migrate; the v1 blob stays", async () => {
    covers("setting:paged.layout.v2");
    const cockpit = JSON.stringify({
      prepress: {
        rightTabs: ["paged.preflight", "paged.links", "paged.separations"],
        activeTab: "paged.links",
      },
    });
    const docks = JSON.stringify({
      prepress: { left: 300, right: 420, leftPinned: true },
    });
    ls.setItem(V1, cockpit);
    ls.setItem(DOCKS_V1, docks);
    const ws = workspaceOf(loadLayout(scope).layout, "prepress");
    const group = locate(ws, "paged.links")!.group;
    expect(group.tabs.map((t) => [t.id, t.order])).toEqual([
      ["paged.preflight", 0],
      ["paged.links", 1],
      ["paged.separations", 2],
    ]);
    expect(group.active).toBe("paged.links");
    expect(ws.docks.left).toMatchObject({ width: 300, pinned: true });
    expect(ws.docks.right?.width).toBe(420);
    saveLayout(scope, loadLayout(scope).layout, () => {});
    await wait(DEBOUNCE_MS + 30);
    expect(ls.getItem(V1)).toBe(cockpit);
    expect(ls.getItem(DOCKS_V1)).toBe(docks);
  });

  test("a change persists after the debounce and loads back", async () => {
    covers("setting:paged.layout.v2");
    const next = updateWorkspace(defaultLayout(), "design", (ws) =>
      closeTab(ws, "paged.library"),
    );
    saveLayout(scope, next, () => {});
    expect(ls.getItem(KEY)).toBeNull();
    await wait(DEBOUNCE_MS + 30);
    expect(loadLayout(scope).layout).toEqual(next);
  });

  test("scoped per workspace, like the cockpit's blobs", async () => {
    covers("setting:paged.layout.v2");
    setChromeStorageScope(scope, "solo-draw");
    saveLayout(scope, defaultLayout(), () => {});
    await wait(DEBOUNCE_MS + 30);
    expect(ls.getItem(KEY)).toBeNull();
    expect(ls.keys().some((k) => k.startsWith(KEY) && k !== KEY)).toBe(true);
  });

  test("a storage that refuses a read: the default, reported", () => {
    covers("setting:paged.layout.v2");
    const refusing: StorageAdapter = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    setEditorStorage(scope, refusing);
    const loaded = loadLayout(scope);
    expect(loaded.failed).toBe(true);
    expect(loaded.source).toBe("default");
  });

  test("a storage that refuses a write: reported, the layout kept in memory", async () => {
    covers("setting:paged.layout.v2");
    const full: StorageAdapter = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    setEditorStorage(scope, full);
    let failures = 0;
    saveLayout(scope, defaultLayout(), () => {
      failures += 1;
    });
    await wait(DEBOUNCE_MS + 30);
    expect(failures).toBe(1);
  });
});
