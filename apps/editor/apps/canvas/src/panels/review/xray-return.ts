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

// Where X-Ray's "Show style" left from (the brief's 22.21): the text range,
// or the items, that were explained, and the camera at the time. Explain
// this jumps to the rule that wins (a style's options); Back returns to the
// same target, text range and zoom. One per editor, in its scope: the
// panel may be unmounted while the style is shown.

import type { Camera, ContentSelection, ElementId } from "@paged-media/client";
import {
  createValueStore,
  documentScoped,
  type EditorScope,
  type ValueStore,
} from "@paged-media/shell";

/** The place a jump left. */
export interface XRayReturn {
  /** The text range explained, or null for items. */
  readonly text: ContentSelection | null;
  /** The items explained (empty for text). */
  readonly elements: readonly ElementId[];
  /** The view at the time. */
  readonly camera: Camera;
  /** What the jump showed, for the Back row ("Feature title"). */
  readonly visited: string;
}

const RETURN = documentScoped("xrayReturn", () =>
  createValueStore<XRayReturn | null>(null),
);

/** This editor's return point. */
export function xrayReturnOf(
  scope: EditorScope,
): ValueStore<XRayReturn | null> {
  return scope.get(RETURN);
}
