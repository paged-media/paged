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

// The shell's colour controls, as its entry exports them: the gradient
// ramp (Concept 2; pure, reused by the editor panel and the rail's chips),
// and (Direct Layout 19.01, 19.10) the one swatch chooser of the rail's
// picker and the Swatches browser, with the colour destination line.

export {
  GradientRamp,
  rampCss,
  type GradientRampProps,
  type RampStop,
} from "./GradientRamp";
export {
  isReservedSwatch,
  nameMatches,
  SwatchChooser,
  swatchIdentity,
  useChipPaint,
  type ChooserSelect,
  type SwatchChooserProps,
} from "./swatch-chooser";
export { isNonePaint, paintName } from "./paint-name";
export { SwatchField, type SwatchFieldProps } from "./swatch-field";
export {
  ColorDestinationBar,
  useColorDestination,
  type ColorDestination,
  type ColorTarget,
} from "./destination";
export { COLOR as COLOR_MESSAGES } from "./messages";
export {
  NO_PAINT,
  normalGraphicsFramePaint,
  useNewObjectPaint,
  useNormalGraphicsFramePaint,
} from "./new-object-paint";
