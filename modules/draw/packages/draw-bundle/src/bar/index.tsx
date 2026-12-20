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

// THE DRAW BAR (Direct Layout 09.38–09.46; editor ADR 1254): draw's
// controls on the host's control bar, contributed as controls and groups
// the host lays out, moves into More, lets the user pin and finds by
// search. Each group applies in draw's own contexts: the vector-graphic
// edit context and the contexts of the tools in hand
// (`paged.layout.tool:<id>`). The tool's own options are the host's to
// draw from the tool's options spec; these are what the options cannot
// say (which anchor, which region, which repeat, what a choice costs).

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  Disposable,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { VECTOR_GRAPHIC_CONTEXT } from "../edit-context";
import {
  DRAW_TOOL_IDS,
  REPEAT_TOOL_IDS,
  SYMBOLISM_TOOL_IDS,
  TEXT_ON_PATH_TOOL_IDS,
} from "../tools";
import {
  ANCHOR_GROUP,
  anchorControls,
  createAnchorBar,
  type AnchorBar,
} from "./anchor-bar";
import { BRUSH_GROUP, WIDTH_GROUP, brushControls } from "./brush-bar";
import { BAR } from "./messages";
import {
  BUCKET_TOOL,
  REGION_GROUP,
  REGION_SELECT_TOOL,
  SHAPE_BUILDER_TOOL,
  createRegionBar,
  regionControls,
  type RegionBar,
} from "./region-bar";
import {
  REPEAT_GROUP,
  createRepeatBar,
  repeatControls,
  type RepeatBar,
} from "./repeat-bar";
import {
  SYMBOL_GROUP,
  createSymbolBar,
  symbolControls,
  type SymbolBar,
} from "./symbol-bar";
import { typePathState, type TypePathState } from "../type-path";
import { TYPE_PATH_GROUP, typePathControls } from "./type-path-bar";

/** The host's context of a tool in hand. */
export const toolContext = (toolId: string): string =>
  `paged.layout.tool:${toolId}`;

/** What the draw bar keeps per activation. */
export interface DrawBar {
  anchor: AnchorBar;
  repeat: RepeatBar;
  symbol: SymbolBar;
  region: RegionBar;
  typePath: TypePathState;
}

export function createDrawBar(host: BundleHost): DrawBar {
  return {
    anchor: createAnchorBar(host),
    repeat: createRepeatBar(host),
    symbol: createSymbolBar(host),
    region: createRegionBar(host),
    typePath: typePathState(host),
  };
}

/** Every group and control of the draw bar, for the given bar state. */
export function drawBarContributions(
  host: BundleHost,
  bar: DrawBar,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const anchorContexts = [
    VECTOR_GRAPHIC_CONTEXT,
    ...DRAW_TOOL_IDS.map(toolContext),
  ];
  return {
    groups: [
      {
        id: ANCHOR_GROUP,
        label: t(BAR.anchorGroup),
        contexts: anchorContexts,
        order: 20,
        priority: 80,
      },
      {
        id: BRUSH_GROUP,
        label: t(BAR.brushGroup),
        contexts: [
          toolContext("media.paged.draw.tool.paintbrush"),
          toolContext("media.paged.draw.tool.blobBrush"),
        ],
        order: 5,
        priority: 80,
      },
      {
        id: WIDTH_GROUP,
        label: t(BAR.widthGroup),
        contexts: [toolContext("media.paged.draw.tool.width")],
        order: 40,
        priority: 90,
        collapse: "never",
      },
      {
        id: REPEAT_GROUP,
        label: t(BAR.repeatGroup),
        contexts: REPEAT_TOOL_IDS.map(toolContext),
        order: 20,
        priority: 85,
      },
      {
        id: REGION_GROUP,
        label: t(BAR.regionGroup),
        contexts: [BUCKET_TOOL, REGION_SELECT_TOOL, SHAPE_BUILDER_TOOL].map(
          toolContext,
        ),
        order: 10,
        priority: 90,
      },
      {
        id: TYPE_PATH_GROUP,
        label: t(BAR.typePathGroup),
        contexts: TEXT_ON_PATH_TOOL_IDS.map(toolContext),
        order: 10,
        priority: 90,
      },
      {
        id: SYMBOL_GROUP,
        label: t(BAR.symbolGroup),
        contexts: SYMBOLISM_TOOL_IDS.map(toolContext),
        order: 5,
        priority: 90,
      },
    ],
    controls: [
      ...anchorControls(host, bar.anchor, anchorContexts),
      ...brushControls(host),
      ...repeatControls(host, bar.repeat),
      ...symbolControls(host, bar.symbol),
      ...regionControls(host, bar.region),
      ...typePathControls(host, bar.typePath),
    ],
  };
}

/** Contribute the draw bar where the host draws controls. */
export function contributeDrawBar(host: BundleHost, bar: DrawBar): Disposable {
  if (!host.supports("contribute.control@1")) return { dispose() {} };
  const { groups, controls } = drawBarContributions(host, bar);
  const subs: Disposable[] = [
    ...groups.map((g) => host.contribute.controlGroup(g)),
    ...controls.map((c) => host.contribute.control(c)),
  ];
  return { dispose: () => subs.forEach((s) => s.dispose()) };
}
