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

// The tool rail's model (chrome/rail/model.ts): the registry's groups as
// sections of slots, the slots bucketed into clusters, a slot's face, the
// stored "last used" faces and the shortcut as the rail shows it.

import { describe, expect, test } from "bun:test";

import {
  deriveClusters,
  deriveSections,
  formatShortcut,
  humanize,
  isInert,
  isPlanned,
  LAST_USED_STORAGE_KEY,
  readLastUsed,
  toolStatusOf,
  tooltipFor,
  writeLastUsed,
  type SectionModel,
} from "../../../src/chrome/rail/model";
import { flyoutPlacement } from "../../../src/chrome/rail/RailTooltip";
import type { EditContextContribution } from "../../../src/registries/edit-context";
import type {
  ToolContribution,
  ToolSectionId,
} from "../../../src/registries/tool";
import { createEditorScope } from "../../../src/state/editor-scope";
import {
  memoryStorage,
  setEditorStorage,
  type StorageAdapter,
} from "../../../src/state/storage";

/** An editor keeping its settings in `storage`. */
const editorOver = (storage: StorageAdapter) => {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  return scope;
};

function tool(
  id: string,
  group: string,
  section: ToolSectionId,
  extra: Partial<ToolContribution> = {},
): ToolContribution {
  return { id, title: humanize(id), icon: "none", group, section, ...extra };
}

/** Groups in registration order, as `ToolRegistry.groups()` hands them. */
function groups(...tools: ToolContribution[]) {
  const m = new Map<string, ToolContribution[]>();
  for (const t of tools) {
    const arr = m.get(t.group);
    if (arr) arr.push(t);
    else m.set(t.group, [t]);
  }
  return m;
}

const ids = (sections: SectionModel[]) =>
  sections.map((s) => [s.section, s.slots.map((slot) => slot.group)]);

describe("deriveSections", () => {
  test("orders the sections selection, drawType, transform, modNav", () => {
    const sections = deriveSections(
      groups(
        tool("hand", "hand", "modNav"),
        tool("rotate", "rotate", "transform"),
        tool("pen", "pen", "drawType"),
        tool("select", "select", "selection"),
      ),
    );
    expect(ids(sections)).toEqual([
      ["selection", ["select"]],
      ["drawType", ["pen"]],
      ["transform", ["rotate"]],
      ["modNav", ["hand"]],
    ]);
  });

  test("a slotOrder hint sorts a slot before the unhinted ones", () => {
    const sections = deriveSections(
      groups(
        tool("pen", "pen", "drawType"),
        tool("text", "text", "drawType"),
        tool("frame", "frame", "drawType", { slotOrder: 1 }),
      ),
    );
    expect(ids(sections)).toEqual([["drawType", ["frame", "pen", "text"]]]);
  });

  test("the face is the working group default, never a planned member", () => {
    const [section] = deriveSections(
      groups(
        tool("star", "shape", "drawType", {
          isGroupDefault: true,
          status: "planned",
        }),
        tool("rect", "shape", "drawType"),
        tool("ellipse", "shape", "drawType", { isGroupDefault: false }),
      ),
    );
    expect(section!.slots[0]!.defaultTool.id).toBe("rect");
  });

  test("an all-planned group shows its planned default", () => {
    const [section] = deriveSections(
      groups(
        tool("a", "g", "drawType", { status: "planned" }),
        tool("b", "g", "drawType", { status: "planned", isGroupDefault: true }),
      ),
    );
    expect(section!.slots[0]!.defaultTool.id).toBe("b");
  });
});

describe("deriveClusters", () => {
  const sections = deriveSections(
    groups(
      tool("hand", "hand", "modNav"),
      tool("select", "select", "selection"),
      tool("pen", "pen", "drawType"),
      tool("brush", "brush", "drawType"),
      tool("swatch", "swatch", "drawType", { cluster: "colour" }),
      tool("media.paged.x.fooBar", "foo", "transform", { cluster: "fooBar" }),
    ),
  );
  const contexts = [
    { type: "rasterImage", toolIds: ["brush"] },
  ] as unknown as EditContextContribution[];

  test("declared, then the claiming context's, then the section's; view last", () => {
    const clusters = deriveClusters(sections, contexts);
    expect(
      clusters.map((c) => [c.cluster, c.slots.map((s) => s.group)]),
    ).toEqual([
      ["select", ["select"]],
      ["draw", ["pen"]],
      ["colour", ["swatch"]],
      ["fooBar", ["foo"]],
      ["context:rasterImage", ["brush"]],
      ["view", ["hand"]],
    ]);
  });

  test("a slot that also works on the page keeps its section's cluster", () => {
    // Draw's Anchors and paths: the vector graphic claims its anchor
    // tools, not Curvature, so the slot stays with the page's drawing.
    const mixed = deriveSections(
      groups(
        tool("addAnchor", "anchors", "drawType"),
        tool("curvature", "anchors", "drawType"),
      ),
    );
    const claimed = [
      { type: "vectorGraphic", toolIds: ["addAnchor"] },
    ] as unknown as EditContextContribution[];
    expect(
      deriveClusters(mixed, claimed).map((c) => [
        c.cluster,
        c.slots.map((s) => s.group),
      ]),
    ).toEqual([["draw", ["anchors"]]]);
  });

  test("an unknown cluster is labelled from its id", () => {
    const labels = deriveClusters(sections, contexts).map((c) => c.label);
    expect(labels).toContain("Foo bar");
    expect(labels).toContain("Raster image");
  });
});

describe("the slot's words", () => {
  test("humanize", () => {
    expect(humanize("rasterImage")).toBe("Raster image");
    expect(humanize("media.paged.x.fooBar")).toBe("Foo bar");
    expect(humanize("snake_case-id")).toBe("Snake case id");
  });

  test("formatShortcut", () => {
    expect(formatShortcut("shift+p")).toBe("⇧P");
    expect(formatShortcut("v")).toBe("V");
    expect(formatShortcut("=")).toBe("=");
  });

  test("a planned tool says so and does not advertise its reserved key", () => {
    const planned = tool("star", "shape", "drawType", {
      title: "Star",
      shortcut: "shift+s",
      status: "planned",
    });
    expect(isPlanned(planned)).toBe(true);
    expect(tooltipFor(planned)).toBe("Star — coming soon");
    const ready = tool("pen", "pen", "drawType", {
      title: "Pen",
      shortcut: "p",
    });
    expect(isPlanned(ready)).toBe(false);
    expect(tooltipFor(ready)).toBe("Pen (P)");
    expect(tooltipFor(tool("pen", "pen", "drawType", { title: "Pen" }))).toBe(
      "Pen",
    );
  });
});

describe("the stored faces", () => {
  test("what writeLastUsed stores, readLastUsed reads", () => {
    const storage = memoryStorage();
    const scope = editorOver(storage);
    writeLastUsed(scope, { shape: "ellipse" });
    expect(storage.getItem(LAST_USED_STORAGE_KEY)).toBe('{"shape":"ellipse"}');
    expect(readLastUsed(scope)).toEqual({ shape: "ellipse" });
  });

  test("reads the stored faces", () => {
    const storage = memoryStorage();
    storage.setItem(
      LAST_USED_STORAGE_KEY,
      JSON.stringify({ shape: "ellipse", pen: "pencil" }),
    );
    expect(readLastUsed(editorOver(storage))).toEqual({
      shape: "ellipse",
      pen: "pencil",
    });
  });

  test("a value that is not an object, or a face that is not an id, reads as unset", () => {
    const storage = memoryStorage();
    for (const raw of ["null", "42", "not json", "[1]"]) {
      storage.setItem(LAST_USED_STORAGE_KEY, raw);
      expect(readLastUsed(editorOver(storage))).toEqual({});
    }
    storage.setItem(
      LAST_USED_STORAGE_KEY,
      JSON.stringify({ shape: 7, pen: "pencil" }),
    );
    expect(readLastUsed(editorOver(storage))).toEqual({ pen: "pencil" });
  });

  test("storage that throws reads as unset and is not written", () => {
    const storage = {
      getItem: (): string | null => {
        throw new Error("denied");
      },
      setItem: (): void => {
        throw new Error("denied");
      },
      removeItem: () => {},
    };
    const scope = editorOver(storage);
    expect(readLastUsed(scope)).toEqual({});
    expect(() => writeLastUsed(scope, { shape: "ellipse" })).not.toThrow();
  });
});

describe("the flyout's place", () => {
  test("down from a slot near the top, up from one near the bottom, inside the window", () => {
    // Direct Layout 10.12: an 800 × 600 window.
    expect(flyoutPlacement({ top: 120, bottom: 160 }, 600)).toEqual({
      top: 120,
      maxHeight: 472,
    });
    expect(flyoutPlacement({ top: 500, bottom: 540 }, 600)).toEqual({
      bottom: 60,
      maxHeight: 532,
    });
  });
});

describe("a tool that does not run here", () => {
  const brush = tool("brush", "brush", "drawType", {
    title: "Brush",
    shortcut: "b",
    unavailable: "Needs WebGPU",
  });

  test("is no planned one, is inert like it, and says why", () => {
    expect([isPlanned(brush), isInert(brush)]).toEqual([false, true]);
    expect(toolStatusOf(brush)).toBe("unavailable");
    expect(tooltipFor(brush)).toBe("Brush (Needs WebGPU)");
    expect(isInert(tool("hand", "hand", "modNav"))).toBe(false);
  });
});
