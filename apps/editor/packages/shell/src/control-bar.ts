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

// The Direct Layout control bar (editor ADR 1254) and the editor's one
// reference point: the bar, its pure allocator and its part in the
// workspace allocator, its contexts, entries and stored arrangement, the
// control registries and the shared reference-point grid. One barrel line
// in the index keeps it below its size limit.

export {
  appliesIn,
  createControlGroupRegistry,
  createControlRegistry,
  type ControlContribution,
  type ControlGroupContribution,
  type ControlGroupRegistry,
  type ControlRegistry,
} from "./registries";
export {
  SharedReferencePointGrid,
  useOriginName,
} from "./components/cockpit/reference-point-grid";
export {
  publishWorkspaceBar,
  workspaceBarOf,
  workspaceBarStoreOf,
  type BarAllocationInput,
  type WorkspaceBar,
} from "./chrome/control-bar/bar-allocation";
export {
  boxReadout,
  decomposeTransform,
  DEFAULT_ORIGIN,
  DEFAULT_TRANSFORM_REFERENCE,
  isReferenceOrigin,
  keepsOwnBox,
  leafReadout,
  linkedSize,
  localFractions,
  moveDelta,
  ORIGIN_KEYS,
  originFractions,
  originKey,
  originOfKey,
  originUv,
  pageBoxOf,
  REFERENCE_ORIGINS,
  REFERENCE_POINT,
  referencePointOf,
  resizedBounds,
  resizedBox,
  setLinkedProportions,
  setReferenceOrigin,
  useReferencePoint,
  type ItemTransform,
  type OriginKey,
  type ReferenceBox,
  type ReferenceLeaf,
  type ReferenceOrigin,
  type ReferenceReadout,
  type TransformParts,
  type TransformReference,
} from "./state/reference-point";

// The words for a load's stage (the canvas, the header, the bar's Opening).
export { loadingWords } from "./cockpit/canvas-frame/LoadingStatus";

// the control bar's pure allocator.
export {
  allocateBar,
  barFrozen,
  type BarCollapse,
  type BarEntry,
  type BarLayout,
  type BarLayoutInput,
  type BarMode,
} from "./chrome/control-bar/bar-layout";
// The bar itself (ControlBar, CustomizeBar, BarTarget) is the subpath
// `@paged-media/shell/control-bar-ui`, so the barrel the editor's entry
// imports does not carry it: only the Direct Layout body and the Control
// panel draw it, and both load on demand (scripts/js-budget.mjs).
export {
  BAR_CONTEXT,
  LAYOUT_CONTEXT,
  resolveBarContexts,
  toolContext,
  useBarContexts,
  type BarContextInput,
  type BarContexts,
} from "./chrome/control-bar/contexts";
export {
  barArrangementOf,
  moveEntry,
  offeredPrefs,
  orderBar,
  parseBarArrangement,
  pinControl,
  pinEntryId,
  PROPERTY_PIN,
  propertyPinId,
  resetBar,
  unpinControl,
  useBarPrefs,
  type BarArrangement,
  type ContextBarPrefs,
  type PinNote,
} from "./chrome/control-bar/bar-arrangement";
export {
  adaptLegacyGroup,
  applicableControls,
  barEntryOf,
  barGroupViews,
  controlWidth,
  type BarGroupView,
  type BarOffer,
} from "./chrome/control-bar/bar-entries";
