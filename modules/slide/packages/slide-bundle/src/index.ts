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

// @paged-media/slide: the paged.slide bundle (manifest + activate(host)).

import { defineBundle } from "@paged-media/plugin-sdk";
import type { PluginManifest } from "@paged-media/plugin-api";

import { activate } from "./activate.js";
import manifestJson from "../manifest.json" with { type: "json" };

export const slideBundle = defineBundle({
  manifest: manifestJson as PluginManifest,
  activate,
});

export default slideBundle;
export { slideEngine, SlideEngine } from "./engine.js";
export type {
  CommentReply,
  ImportReport,
  Imported,
  ItemReport,
  SlideComment,
  SlideReport,
  Transition,
} from "./engine.js";
export {
  contributeSlideObjectModel,
  DECK_ADDRESS,
  DUPLICATE_SLIDE_COMMAND,
  IMPORT_PPTX_COMMAND,
  LABEL_KEY,
  NEW_SLIDE_COMMAND,
  layoutAddress,
  placeholderAddress,
  slideAddress,
} from "./object-model.js";
export type {
  DeckLabel,
  PlaceholderLabel,
  SlideRecord,
  TransitionRecord,
} from "./object-model.js";
export { SLIDE_PANEL_FIELDS, type PanelFieldList } from "./panel-fields.js";
export {
  slidePanels,
  addressFor,
  MOVE_SLIDE_TO_COMMAND,
  SHOW_FONTS_COMMAND,
} from "./panels.js";
export {
  aspectRatio,
  publishSlidePanelBindings,
  SLIDE_BIND,
} from "./panel-bindings.js";
export {
  CMD as SLIDE_COMMANDS,
  DECK_CONTEXT,
  SLIDE_KEYBINDINGS,
  SLIDE_NORMAL_VIEW_KEYS,
} from "./commands.js";
export { COMMENTS_PANEL_ID } from "./activate.js";
// The chart data sheet's frame (slide ADR 724 amendment 1): the editor's
// round trip through the workbook door mounts it over paged.sheet's grid.
export { makeChartDataSurface } from "./chart-data-surface.js";
export { rangesOf, type GridSheet } from "./charts.js";
