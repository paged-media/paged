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

// The gesture handlers, for a test or a host that drives one by hand. The
// editor never imports this entry: its tools load their handlers when they
// are armed (built-in-tools.ts, Direct Layout BUD-2), and a module this
// barrel names would otherwise load with the page (index.ts).

export { createArtboardHandler } from "./handlers/artboard-tool";
export { createEllipseHandler } from "./handlers/ellipse-tool";
export { createFreeTransformHandler } from "./handlers/free-transform-tool";
export { createGradientFeatherHandler } from "./handlers/gradient-feather-tool";
// Direct Layout 09.32 — the Gradient tool's bar reads the selection's ramp.
export {
  createGradientSwatchHandler,
  fillRampOf,
  type RampStop,
} from "./handlers/gradient-tool";
export { createLineHandler } from "./handlers/line-tool";
export { createPageHandler } from "./handlers/page-tool";
export { createPencilHandler } from "./handlers/pencil-tool";
export { createPenHandler } from "./handlers/pen-tool";
export { penCursor, type PenState } from "./handlers/pen-states";
export {
  createPolygonHandler,
  livePolygonInsert,
} from "./handlers/polygon-tool";
export { createRectangleHandler } from "./handlers/rectangle-tool";
export { createScissorsHandler } from "./handlers/scissors-tool";
export { createShearHandler } from "./handlers/shear-tool";
export { createSmoothHandler } from "./handlers/smooth-tool";
export {
  createRotateHandler,
  createScaleHandler,
  createTransformGestureHandler,
  type TransformGestureKind,
} from "./handlers/transform-tools";
