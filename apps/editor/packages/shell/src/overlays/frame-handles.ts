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

import { useOptionalContentSelection } from "../state/content-selection-context";
import { useSelection } from "../state/selection-context";

/**
 * Whether the selected frames show their handles (resize, rotate). They do
 * while the frame itself is what a drag would change (Direct Layout 09.13,
 * "Show resize handles in frame mode"), so not
 *
 * - in path-edit mode, which edits the element's POINTS: every press on the
 *   canvas is the path's there, and a frame handle would be drawn and dead;
 * - with the caret in a story: a press sets the caret or selects text, and a
 *   handle beside the words would resize the frame under them.
 *
 * The outline stays in both, and the handles come back with the frame.
 */
export function useFrameHandlesShown(): boolean {
  const { pathEditMode } = useSelection();
  const inText = useOptionalContentSelection()?.contentSelection != null;
  return !pathEditMode && !inText;
}
