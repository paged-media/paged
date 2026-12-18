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

// Editor ADR 1259 (Direct Layout C3) — the pure parts of an edit
// context's entry and exit: which ways out put the view back, which
// entry is put back when several levels leave, which panels a context
// opens and in what order, what the trail says about leaving, and which
// module a frame's content needs when its owner is absent.

import { describe, expect, test } from "bun:test";

import {
  entryToRestore,
  restoresTabs,
  restoresView,
  sameCamera,
  sameSelection,
  type ContextEntryState,
} from "../../src/state/context-entry-state";
import { exitHintOf } from "../../src/state/context-exit-hint";
import { contextPanels } from "../../src/state/edit-context-controller";
import {
  absentOwner,
  capabilityOf,
  metadataOwners,
} from "../../src/state/owner-absent";
import type { EditContextFrame } from "../../src/state/edit-context-store";

const frame = (id: string) => ({ id }) as EditContextFrame;
const entry = (scale: number): ContextEntryState => ({
  selection: [],
  camera: { scale, tx: 0, ty: 0 } as never,
  tabs: null,
});

describe("what leaving puts back", () => {
  test("going back (Escape, the breadcrumb, the module) restores the view; going elsewhere does not", () => {
    for (const cause of ["escape", "breadcrumb", "module"] as const)
      expect(restoresView(cause), cause).toBe(true);
    for (const cause of [
      "click-outside",
      "tool-pick",
      "selection-change",
      "profile-change",
      "document-switch",
      "document",
    ] as const)
      expect(restoresView(cause), cause).toBe(false);
  });

  test("the docks go back on every way out but a document's going", () => {
    expect(restoresTabs("tool-pick")).toBe(true);
    expect(restoresTabs("escape")).toBe(true);
    expect(restoresTabs("document-switch")).toBe(false);
    expect(restoresTabs("document")).toBe(false);
  });

  test("several levels leaving put back the outermost one's entry", () => {
    const saved = new Map([
      ["outer", entry(1)],
      ["inner", entry(4)],
    ]);
    expect(
      entryToRestore([frame("inner"), frame("outer")], saved)?.camera,
    ).toEqual(entry(1).camera);
    expect(entryToRestore([frame("inner")], saved)?.camera).toEqual(
      entry(4).camera,
    );
    expect(entryToRestore([frame("gone")], saved)).toBeNull();
  });

  test("same camera, same selection", () => {
    expect(
      sameCamera(
        { scale: 1, tx: 2, ty: 3 } as never,
        {
          scale: 1,
          tx: 2,
          ty: 3,
        } as never,
      ),
    ).toBe(true);
    expect(
      sameCamera(
        { scale: 1, tx: 2, ty: 3 } as never,
        {
          scale: 2,
          tx: 2,
          ty: 3,
        } as never,
      ),
    ).toBe(false);
    const a = { kind: "rectangle", id: "a" } as never;
    const b = { kind: "rectangle", id: "b" } as never;
    expect(sameSelection([a], [a])).toBe(true);
    expect(sameSelection([a], [b])).toBe(false);
    expect(sameSelection([a, b], [a])).toBe(false);
  });
});

describe("the panels a context opens", () => {
  test("its own and those that serve its type, in ascending priority (the last shows)", () => {
    const ids = contextPanels(
      { type: "vectorGraphic", panelIds: ["d.anchors"] },
      [
        { id: "d.anchors" },
        { id: "d.stroke", contexts: ["vectorGraphic"], priority: 5 },
        { id: "d.layers", contexts: ["vectorGraphic"], priority: -1 },
        { id: "i.brushes", contexts: ["rasterImage"], priority: 9 },
      ],
    );
    expect(ids).toEqual(["d.layers", "d.anchors", "d.stroke"]);
  });
});

describe("what the trail says about leaving", () => {
  test("clean, applies (with a count), asks, applying", () => {
    expect(
      exitHintOf({
        dirty: false,
        policy: "draft",
        pendingCount: 0,
        applying: false,
      }),
    ).toEqual({ kind: "clean" });
    expect(
      exitHintOf({
        dirty: true,
        policy: "draft",
        pendingCount: 2,
        applying: false,
      }),
    ).toEqual({ kind: "applies", count: 2 });
    expect(
      exitHintOf({
        dirty: true,
        policy: "ask",
        pendingCount: 0,
        applying: false,
      }),
    ).toEqual({ kind: "asks" });
    expect(
      exitHintOf({
        dirty: true,
        policy: "draft",
        pendingCount: 2,
        applying: true,
      }),
    ).toEqual({ kind: "applying" });
  });
});

describe("owner absent", () => {
  const meta = (key: string) => ({
    value: { type: "pluginMetadata", value: { key } },
  });
  test("a frame's module owners are its x-paged keys with a module id; the host's own keys are not", () => {
    expect(
      metadataOwners([
        meta("x-paged:media.paged.sheet"),
        meta("x-paged:oid"),
        meta("x-paged:media.paged.sheet"),
        meta("other:thing"),
        { value: { type: "text" } },
      ]),
    ).toEqual(["media.paged.sheet"]);
  });

  test("the first owner that is not here, and the capability it carries", () => {
    expect(
      absentOwner(["media.paged.sheet", "media.paged.web"], (id) =>
        id.endsWith("sheet"),
      ),
    ).toBe("media.paged.web");
    expect(absentOwner(["media.paged.sheet"], () => true)).toBeNull();
    expect(capabilityOf("media.paged.sheet")).toBe("the spreadsheet");
    expect(capabilityOf("com.example.thing")).toBe("its content");
  });
});
