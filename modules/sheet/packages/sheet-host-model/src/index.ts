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

// @paged-media/sheet-host-model — what the bundle knows of the engine's
// answers: their types, the grid's painting and hit testing, addresses, and
// the binding a placed frame carries. What a placement writes on the page is
// the engine's (`sheet_file::page`, sheet ADR 537).

export {
  type Align,
  type DataBarRect,
  type LoweredCell,
  type LoweredColumn,
  type LoweredRow,
  type LoweredContent,
  type LoweredStyle,
  type ThemeRefIr,
  type BorderLine,
  type BorderLines,
  type FillGradient,
  type IconRect,
  type FillPattern,
  type LoweredPicture,
  type LoweredShape,
  type LoweredShapeAnchor,
  type LoweredShapeItem,
  type LoweredPreset,
  type OfficeLineEnd,
  type LoweredRun,
  type Merge,
  type Page,
  type Rule,
  type Rules,
  type Bounds,
  type Placement,
  tableCellPositionOf,
  themeSwatchId,
  HEADING_INDEX,
} from "./lowered";

export {
  a1OfCell,
  a1OfRange,
  columnIndex,
  MAX_COL,
  MAX_ROW,
  rectOfA1,
  type A1Rect,
} from "./a1";

export {
  BINDING_KEY,
  BINDING_VERSION,
  cellOfA1,
  contentHash,
  parseBinding,
  rangeTopLeft,
  type Binding,
  type BindingData,
  type FramePrint,
  type FrameSizing,
  type FrameView,
  type TableRecord,
  type ChainRecord,
  type ChainTableRecord,
} from "./binding";

export {
  isCellStylePath,
  planCellStyleFromEntries,
  type CellStylePlan,
  type ReadEntry,
} from "./cell-style";

export {
  DEFAULT_GRID_SVG_OPTIONS,
  cellEditorRect,
  cellRect,
  fillOnce,
  colAt,
  colBand,
  colPos,
  rowAt,
  rowBand,
  rowPos,
  cssColorToScenePaint,
  FILL_HANDLE_PT,
  fillHandleRect,
  hitFillHandle,
  hitSelectionBorder,
  gridSceneToSceneLayer,
  gridSceneToSvg,
  hitCell,
  linkAt,
  pictureBox,
  pictureKey,
  selectionRect,
  viewportHeightPt,
  viewportWidthPt,
  type GridCell,
  type GridCommentMarker,
  type FrameWindow,
  type FrameWindowSpec,
  type GridDataBar,
  type GridSparkline,
  type GridLink,
  type GridPicture,
  type GridFreeze,
  type GridMerge,
  type GridScene,
  type GridSelection,
  type GridSvgOptions,
  type GridViewport,
} from "./grid";

export {
  columnLetters,
  DEFAULT_HEADING_STYLE,
  paintGridScene,
  rowHeadingWidthPt,
  type HeadingStyle,
  type PaintContext,
  type PaintOptions,
  hiddenBoundaries,
} from "./grid-paint";

export {
  applyCompletion,
  arityHint,
  completionTokenAt,
  matchFunctions,
  type CompletionToken,
  type FunctionEntry,
} from "./completions";

export type {
  ChartGeometry,
  ChartPrimitive,
  LinePrim,
  NativeFx,
  PolygonPrim,
  RectPrim,
  TextAnchor,
  TextPrim,
  WedgePrim,
} from "./chart";
