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

// DIRECT LAYOUT 10.13–10.21 — the image's tools in the brief's nine
// families: each tool the bundle registers is in one family, in the
// image context's tool set (a tool picked from a family card stays in the
// image), and the tone and detail tools carry glyphs of their own.

import { describe, expect, it } from "bun:test";

import type { ToolContribution } from "@paged-media/plugin-api";
import { loadBundle } from "@paged-media/plugin-sdk";

import { imageBundle } from "../src";
import { IMAGE_TOOL_IDS } from "../src/tool-families";
import {
  makeFakeEditor,
  mapBacking,
  shellStub,
  silentConsole,
} from "./helpers";

const T = "media.paged.image.tool";

function load() {
  const fake = makeFakeEditor();
  const contexts: { type: string; toolIds?: string[] }[] = [];
  const loaded = loadBundle(() => fake.editor, imageBundle, {
    console: silentConsole,
    storage: mapBacking(),
    shell: shellStub(),
    onEditContextRegistered: (c: unknown) => {
      contexts.push(c as { type: string; toolIds?: string[] });
      return { dispose() {} };
    },
  } as never);
  const tools = fake.tools
    .ids()
    .map((id) => fake.tools.get(id) as unknown as ToolContribution);
  return { loaded, contexts, tools };
}

/** The families as the rail reads them: family → slot, sub-sections. */
function families(tools: readonly ToolContribution[]) {
  const out = new Map<
    string,
    { slots: Set<string>; tools: string[]; faces: string[]; subs: string[] }
  >();
  const rank = (t: ToolContribution) =>
    (t.slotOrder ?? 0) * 100 + (t.order ?? 0);
  for (const t of [...tools].sort((a, b) => rank(a) - rank(b))) {
    const f = out.get(t.family!) ?? {
      slots: new Set<string>(),
      tools: [],
      faces: [],
      subs: [],
    };
    f.slots.add(t.group);
    f.tools.push(t.id.slice(T.length + 1));
    if (t.isGroupDefault) f.faces.push(t.id.slice(T.length + 1));
    if (t.subsection && !f.subs.includes(t.subsection))
      f.subs.push(t.subsection);
    out.set(t.family!, f);
  }
  return out;
}

describe("the image's tool families", () => {
  it("every registered tool is in one of the nine families, each one slot with one face", () => {
    const { loaded, tools } = load();
    expect(tools).toHaveLength(53);
    expect(new Set(tools.map((t) => t.id))).toEqual(new Set(IMAGE_TOOL_IDS));
    const byFamily = families(tools);
    expect([...byFamily.keys()]).toEqual([
      "Image · Selections",
      "Image · Pixels and crop",
      "Image · Brushes and history",
      "Image · Erasers and fills",
      "Image · Repair",
      "Image · Tone and detail",
      "Image · Image paths",
      "Image · Shapes and type",
      "Image · Inspect and slice",
    ]);
    expect([...byFamily.values()].map((f) => f.tools.length)).toEqual([
      9, 4, 6, 5, 8, 6, 4, 6, 5,
    ]);
    for (const [name, f] of byFamily) {
      expect(f.slots.size, name).toBe(1);
      expect(f.faces, name).toHaveLength(1);
      expect([...f.slots][0], name).toBe(`${T}.${f.faces[0]}`);
    }
    // The brief's sub-sections, and the card's order within them.
    expect(byFamily.get("Image · Selections")!.tools).toEqual([
      "marqueeRect",
      "marqueeEllipse",
      "lasso",
      "polygonal-lasso",
      "magneticLasso",
      "magicWand",
      "quickSelect",
      "objectSelection",
      "refineEdge",
    ]);
    expect([...byFamily.values()].map((f) => f.subs)).toEqual([
      ["Selection by content"],
      ["Crop the image"],
      ["Restore from history"],
      ["Fill a region"],
      ["Content-aware repair"],
      ["Detail"],
      [],
      ["Image text"],
      ["Image output"],
    ]);
    // Move pixels leads its family; the Healing brush (J) is Repair's face.
    expect(byFamily.get("Image · Pixels and crop")!.faces).toEqual(["move"]);
    expect(byFamily.get("Image · Repair")!.faces).toEqual(["heal"]);
    // No image tool sits in a host slot any more (the Eyedropper's).
    expect(tools.every((t) => t.group.startsWith(`${T}.`))).toBe(true);
    for (const t of tools) expect(t.familyHint, t.id).toBeTruthy();
    loaded.dispose();
  });

  it("the image context claims every family tool: none leaves the image when picked", () => {
    const { loaded, contexts, tools } = load();
    const ctx = contexts.find((c) => c.type === "rasterImage")!;
    for (const t of tools) expect(ctx.toolIds, t.id).toContain(t.id);
    // The twelve the manifest left out before (Direct Layout's inventory).
    for (const id of [
      "polygonal-lasso",
      "quickSelect",
      "perspectiveCrop",
      "freeformPen",
      "directSelect",
      "ellipseShape",
      "polygonShape",
      "lineShape",
      "customShape",
      "magneticLasso",
      "refineEdge",
      "objectSelection",
    ])
      expect(ctx.toolIds).toContain(`${T}.${id}`);
    loaded.dispose();
  });

  it("the tone and detail tools each carry a glyph of their own", () => {
    const { loaded, tools } = load();
    const glyphs = ["dodge", "burn", "sponge", "blur", "sharpen", "smudge"].map(
      (id) => tools.find((t) => t.id === `${T}.${id}`)!.iconSvg,
    );
    for (const g of glyphs) {
      expect(g).toContain('stroke="currentColor"');
      expect(g).not.toMatch(/<script|on\w+=|foreignObject/i);
    }
    expect(new Set(glyphs).size).toBe(6);
    loaded.dispose();
  });
});
