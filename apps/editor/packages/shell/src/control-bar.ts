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

// The Direct Layout control bar's registries (editor ADR 1254) and the
// editor's one reference point with its shared grid. One barrel line in
// the index keeps it below its size limit. The bar itself, its allocator,
// contexts, entries and stored arrangement are the subpath
// `@paged-media/shell/control-bar-ui` (control-bar-ui.ts).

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
