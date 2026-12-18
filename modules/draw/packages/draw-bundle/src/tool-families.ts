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

// DIRECT LAYOUT 10.07–10.12 — Draw's tools in the brief's six families,
// one rail slot each: Anchors and paths, Vector brushes, Regions and cuts,
// Liquify, Repeat and space, Symbols. The table is the one place a tool's
// slot, family, sub-section and order are written; `drawTools` names each
// tool and its gesture and is placed here. The Knife alone stays in the
// host's Scissors slot (the brief links the two): its family card lists
// it with Regions and cuts, and the Scissors card lists it under that
// name.

import type {
  ToolContribution,
  ToolGroupId,
  ToolSectionId,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

const T = "media.paged.draw.tool";

const M = defineMessages("draw.tools", {
  familyAnchorsAndPaths: "Draw · Anchors and paths",
  familyAnchorsAndPathsHint:
    "Type on a Path attaches a story. Preview the text and the destination path first.",
  selectionAndReshaping: "Selection and reshaping",
  familyVectorBrushes: "Draw · Vector brushes",
  familyVectorBrushesHint:
    "Each brush keeps its own nib size and angle. The Width tool acts on a stroke.",
  familyRegionsAndCuts: "Draw · Regions and cuts",
  familyRegionsAndCutsHint:
    "The highlighted region shows what will merge, fill or be selected. Knife cuts across the artwork, Scissors at one point.",
  shapeAndCut: "Shape and cut",
  familyLiquify: "Draw · Liquify",
  familyLiquifyHint: "Each brush keeps its own size and intensity.",
  familyRepeatAndSpace: "Draw · Repeat and space",
  familyRepeatAndSpaceHint:
    "Repeat steers a selected repeat. Select a repeat to show its handles.",
  perspective: "Perspective",
  familySymbols: "Draw · Symbols",
  familySymbolsHint:
    "The Symbolism tools change the selected instances. 9-Slice Guides changes the symbol, and every instance follows.",
  selectedInstance: "Selected instance",
});

type Message = keyof typeof M;

/** A tool as `drawTools` writes it: the families place it. */
export type DrawToolSpec = Omit<ToolContribution, "group" | "section">;

interface Family {
  /** The rail slot (the group) and the section it sorts in. */
  slot: ToolGroupId;
  section: ToolSectionId;
  /** The family's name and its card's note. */
  name: Message;
  hint: Message;
  /** The tools in the card's order, each with its sub-section (none: the
   *  card's first, unnamed one) and, for a tool kept in a host slot, that
   *  slot and its section. */
  tools: readonly (readonly [
    tool: string,
    subsection?: Message,
    slot?: readonly [ToolGroupId, ToolSectionId],
  ])[];
}

/** The brief's six families, in its order (10.07 to 10.12). */
const FAMILIES: readonly Family[] = [
  {
    slot: "anchors",
    section: "drawType",
    name: "familyAnchorsAndPaths",
    hint: "familyAnchorsAndPathsHint",
    tools: [
      ["addAnchor"],
      ["deleteAnchor"],
      ["convertAnchor"],
      ["curvature"],
      ["lassoSelect", "selectionAndReshaping"],
      ["reshape", "selectionAndReshaping"],
      ["typeOnPath", "selectionAndReshaping"],
    ],
  },
  {
    slot: "vectorBrushes",
    section: "drawType",
    name: "familyVectorBrushes",
    hint: "familyVectorBrushesHint",
    tools: [["paintbrush"], ["blobBrush"], ["eraserBrush"], ["width"]],
  },
  {
    slot: "shapeBuilder",
    section: "drawType",
    name: "familyRegionsAndCuts",
    hint: "familyRegionsAndCutsHint",
    tools: [
      ["shapeBuilder"],
      ["livePaintBucket"],
      ["livePaintSelect"],
      ["shaper", "shapeAndCut"],
      ["join", "shapeAndCut"],
      ["knife", "shapeAndCut", ["scissors", "transform"]],
      ["pathEraser", "shapeAndCut"],
    ],
  },
  {
    slot: "liquify",
    section: "transform",
    name: "familyLiquify",
    hint: "familyLiquifyHint",
    tools: [
      ["warp"],
      ["twirl"],
      ["pucker"],
      ["bloat"],
      ["scallop"],
      ["crystallize"],
      ["wrinkle"],
    ],
  },
  {
    slot: "repeat",
    section: "transform",
    name: "familyRepeatAndSpace",
    hint: "familyRepeatAndSpaceHint",
    tools: [
      ["repeat"],
      ["flare"],
      ["puppetWarp"],
      ["envelopeMesh"],
      ["perspectiveGrid", "perspective"],
      ["perspectiveSelect", "perspective"],
    ],
  },
  {
    slot: "symbolism",
    section: "transform",
    name: "familySymbols",
    hint: "familySymbolsHint",
    tools: [
      ["symbolSprayer"],
      ["symbolShifter"],
      ["symbolScruncher"],
      ["symbolSizer"],
      ["symbolSpinner"],
      ["symbolStainer"],
      ["symbolScreener"],
      ["symbolNineSlice", "selectedInstance"],
    ],
  },
];

/** Draw's slots sort after the host's in each section (a host slot
 *  takes 1000 and up), in the families' order. */
const SLOT_ORDER = 4000;

/** Every Draw tool, in the families' order. */
export const DRAW_FAMILY_TOOL_IDS: readonly string[] = FAMILIES.flatMap((f) =>
  f.tools.map(([tool]) => `${T}.${tool}`),
);

/** `spec` placed in its family: its slot and section, its order in the
 *  card, family, sub-section and note; the first tool is the slot's face
 *  until the user picks another. */
export function placeDrawTool(spec: DrawToolSpec): ToolContribution {
  for (const [index, family] of FAMILIES.entries()) {
    const at = family.tools.findIndex(([tool]) => `${T}.${tool}` === spec.id);
    if (at < 0) continue;
    const [, subsection, hostSlot] = family.tools[at]!;
    return {
      ...spec,
      group: hostSlot?.[0] ?? family.slot,
      section: hostSlot?.[1] ?? family.section,
      ...(hostSlot ? {} : { slotOrder: SLOT_ORDER + index }),
      // A tool in a host slot follows the host's own members.
      order: hostSlot ? 100 + at : at,
      family: t(M[family.name]),
      familyHint: t(M[family.hint]),
      ...(subsection ? { subsection: t(M[subsection]) } : {}),
      ...(at === 0 ? { isGroupDefault: true } : {}),
    };
  }
  throw new Error(`paged.draw: ${spec.id} is in no tool family`);
}
