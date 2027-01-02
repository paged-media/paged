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
// families, one rail slot each: Selections, Pixels and crop, Brushes and
// history, Erasers and fills, Repair, Tone and detail, Image paths, Shapes
// and type, Inspect and slice. The table is the one place a tool's slot,
// family, sub-section and order are written; a registration names the
// tool and its gesture, and `contributeTool` here places it. Every tool
// the families hold is the image context's (`IMAGE_TOOL_IDS`), so a tool
// picked from a family's card or found by name keeps the image open.

import type {
  BundleHost,
  Disposable,
  GestureHandler,
  ToolContribution,
  ToolSectionId,
} from "@paged-media/plugin-api";
import { contributeTool as sdkContributeTool } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import { ownPicture } from "./own-picture";
import { contributeWhereItRuns, needsGpu, pictureTool } from "./picture-tools";
import { IMAGE_TOOL_GLYPHS } from "./tool-glyphs";

const T = "media.paged.image.tool";

const TOOL = defineMessages("image.tool", {
  familySelections: "Image · Selections",
  familySelectionsHint:
    "Close a polygon with Enter. Escape cancels the outline and keeps the image open.",
  selectionByContent: "Selection by content",
  familyPixelsAndCrop: "Image · Pixels and crop",
  familyPixelsAndCropHint:
    "Move pixels acts on the image's selection or layer. V returns to the layout.",
  cropTheImage: "Crop the image",
  familyBrushesAndHistory: "Image · Brushes and history",
  familyBrushesAndHistoryHint:
    "History brushes need a source state. Choose it before painting.",
  restoreFromHistory: "Restore from history",
  familyErasersAndFills: "Image · Erasers and fills",
  familyErasersAndFillsHint:
    "Erasers leave transparency where the layer allows it. Paint bucket and Gradient fill with the image's colors.",
  fillARegion: "Fill a region",
  familyRepair: "Image · Repair",
  familyRepairHint:
    "Sampling brush marks the source area for content-aware fill.",
  contentAwareRepair: "Content-aware repair",
  familyToneAndDetail: "Image · Tone and detail",
  familyToneAndDetailHint:
    "Use the same patch of the photograph to compare each effect.",
  detail: "Detail",
  familyImagePaths: "Image · Image paths",
  familyImagePathsHint:
    "These tools edit paths inside the image. P and A edit page paths.",
  familyShapesAndType: "Image · Shapes and type",
  familyShapesAndTypeHint:
    "Choose Shape, Path or Pixels before drawing. Image Type edits text within the picture.",
  imageText: "Image text",
  familyInspectAndSlice: "Image · Inspect and slice",
  familyInspectAndSliceHint:
    "A slice defines an output region. It leaves the image crop in place.",
  imageOutput: "Image output",
});

type Message = keyof typeof TOOL;

/** A tool as its registration writes it: the families place it. */
export type ImageToolSpec = Omit<ToolContribution, "group" | "section">;

interface Family {
  /** The family's name and its card's note. */
  name: Message;
  hint: Message;
  /** The rail section the slot sorts in (the families' order). */
  section: ToolSectionId;
  /** The tools in the card's order, each with its sub-section; none: the
   *  card's first, unnamed one. */
  tools: readonly (readonly [tool: string, subsection?: Message])[];
  /** The slot's face before the user picks one, when not the first; the
   *  slot is named by its face. */
  face?: string;
}

/** The brief's nine families, in its order (10.13 to 10.21). */
const FAMILIES: readonly Family[] = [
  {
    name: "familySelections",
    hint: "familySelectionsHint",
    section: "selection",
    tools: [
      ["marqueeRect"],
      ["marqueeEllipse"],
      ["lasso"],
      ["polygonal-lasso"],
      ["magneticLasso"],
      ["magicWand", "selectionByContent"],
      ["quickSelect", "selectionByContent"],
      ["objectSelection", "selectionByContent"],
      ["refineEdge", "selectionByContent"],
    ],
  },
  {
    // Move pixels leads (the brief: out of the crop flyout).
    name: "familyPixelsAndCrop",
    hint: "familyPixelsAndCropHint",
    section: "selection",
    tools: [
      ["move"],
      ["transform"],
      ["crop", "cropTheImage"],
      ["perspectiveCrop", "cropTheImage"],
    ],
  },
  {
    name: "familyBrushesAndHistory",
    hint: "familyBrushesAndHistoryHint",
    section: "drawType",
    tools: [
      ["brush"],
      ["pencil"],
      ["mixerBrush"],
      ["colorReplacement"],
      ["historyBrush", "restoreFromHistory"],
      ["artHistoryBrush", "restoreFromHistory"],
    ],
  },
  {
    name: "familyErasersAndFills",
    hint: "familyErasersAndFillsHint",
    section: "drawType",
    tools: [
      ["eraser"],
      ["backgroundEraser"],
      ["magicEraser"],
      ["bucket", "fillARegion"],
      ["gradient", "fillARegion"],
    ],
  },
  {
    // The Healing brush (J) is the face; Clone stamp leads the card.
    name: "familyRepair",
    hint: "familyRepairHint",
    section: "drawType",
    face: "heal",
    tools: [
      ["clone"],
      ["heal"],
      ["spotHeal"],
      ["patch"],
      ["redEye"],
      ["contentAwareMove", "contentAwareRepair"],
      ["remove", "contentAwareRepair"],
      ["cafSampling", "contentAwareRepair"],
    ],
  },
  {
    name: "familyToneAndDetail",
    hint: "familyToneAndDetailHint",
    section: "drawType",
    tools: [
      ["dodge"],
      ["burn"],
      ["sponge"],
      ["blur", "detail"],
      ["sharpen", "detail"],
      ["smudge", "detail"],
    ],
  },
  {
    name: "familyImagePaths",
    hint: "familyImagePathsHint",
    section: "drawType",
    tools: [["pen"], ["freeformPen"], ["pathSelect"], ["directSelect"]],
  },
  {
    name: "familyShapesAndType",
    hint: "familyShapesAndTypeHint",
    section: "drawType",
    tools: [
      ["rectangleShape"],
      ["ellipseShape"],
      ["polygonShape"],
      ["lineShape"],
      ["customShape"],
      ["type", "imageText"],
    ],
  },
  {
    name: "familyInspectAndSlice",
    hint: "familyInspectAndSliceHint",
    section: "modNav",
    tools: [
      ["colorSampler"],
      ["ruler"],
      ["count"],
      ["note"],
      ["slice", "imageOutput"],
    ],
  },
];

/** Every image tool, in the families' order: the image context's tools. */
export const IMAGE_TOOL_IDS: readonly string[] = FAMILIES.flatMap((f) =>
  f.tools.map(([tool]) => `${T}.${tool}`),
);

/** The image's slots sort after the host's in each section (a host slot
 *  takes 1000 and up), in the families' order. */
const SLOT_ORDER = 5000;

/** `spec` placed in its family: its slot, section, order in the card,
 *  family, sub-section and note, the slot's face, and its own glyph. */
export function placeImageTool(spec: ImageToolSpec): ToolContribution {
  for (const [index, family] of FAMILIES.entries()) {
    const at = family.tools.findIndex(([tool]) => `${T}.${tool}` === spec.id);
    if (at < 0) continue;
    const [tool, subsection] = family.tools[at]!;
    const face = family.face ?? family.tools[0]![0];
    const glyph = IMAGE_TOOL_GLYPHS[spec.id];
    return {
      ...spec,
      group: `${T}.${face}`,
      section: family.section,
      slotOrder: SLOT_ORDER + index,
      order: at,
      family: t(TOOL[family.name]),
      familyHint: t(TOOL[family.hint]),
      ...(subsection ? { subsection: t(TOOL[subsection]) } : {}),
      ...(tool === face ? { isGroupDefault: true } : {}),
      ...(glyph ? { iconSvg: glyph } : {}),
    };
  }
  throw new Error(`paged.image: ${spec.id} is in no tool family`);
}

/** An image tool's gesture that says what it takes off the canvas while
 *  another tool is held over it; without `onSuspend`, nothing. */
export type ImageGesture = GestureHandler & { onSuspend?(): void };

/** A spring-load (Space for the Hand) hands this same handler back on
 *  release and activates nothing, so a tool keeps all it holds through one:
 *  its place on the frame, an outline in progress, an open crop (Direct
 *  Layout 10.15). A handler that dropped them on every deactivation came
 *  back unable to paint. */
function keptWhileSuspended(make: () => ImageGesture): () => GestureHandler {
  return () => {
    const g = make();
    return {
      ...g,
      onDeactivate(reason) {
        if (reason === "suspend") g.onSuspend?.();
        else g.onDeactivate(reason);
      },
    };
  };
}

/** Contribute an image tool, placed in its family. In the application one
 *  that only the GPU runs says so once the engine has found none. */
export function contributeTool(
  host: BundleHost,
  spec: ImageToolSpec,
): Disposable {
  const { gesture } = spec;
  const own = ownPicture(host);
  const placed = placeImageTool({
    ...(own ? pictureTool(spec) : spec),
    ...(gesture ? { gesture: keptWhileSuspended(gesture) } : {}),
  });
  if (!own || !needsGpu(spec.id)) return sdkContributeTool(host, placed);
  return contributeWhereItRuns(host, placed, (tool) =>
    sdkContributeTool(host, tool),
  );
}
