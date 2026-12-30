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

// Where a loaded picture would go (Direct Layout 09.25): the target under
// a client point, by the engine's hit test (`dropTargetAt`), and what a
// click there does, in the drop zone's words (`resolveDropIntent`, editor
// ADR 1205). One implementation for a dropped file and a loaded cursor:
// an empty graphic frame is filled, one that holds a picture has it
// replaced, a page or the pasteboard gets a new frame.

import {
  resolveDropIntent,
  type DropFile,
  type DropIntent,
} from "./drop-intent";
import type { DropTarget } from "./drop-intent";
import { dropTargetAt, type ResolvedDropTarget } from "./drop-target";
import type { PagedEditor } from "./paged-editor";

/** Where a click puts the next file. */
export interface PlacementDestination {
  /** What a click there does, and the frame that takes the picture. */
  readonly intent: DropIntent;
  /** What is under the pointer. */
  readonly target: DropTarget;
  /** The page it lands on, counted from 1; null on the pasteboard. */
  readonly page: number | null;
}

/** The destination of `files[0]` at the client point `at` of `editor`'s
 *  canvas, and the frame's box on screen when a frame takes it. The Place
 *  command already decided that placing is allowed here; this only names
 *  where. */
export async function placementDestinationAt(
  editor: PagedEditor,
  files: readonly DropFile[],
  at: { clientX: number; clientY: number },
): Promise<{
  destination: PlacementDestination;
  frame: ResolvedDropTarget["frame"];
}> {
  const { target, frame } = await dropTargetAt(editor, at.clientX, at.clientY);
  const intent = resolveDropIntent({
    files,
    target,
    needsSave: false,
    role: "author",
    canPlace: true,
    placing: true,
    canOpen: false,
    importer: () => null,
  });
  const pageId =
    target.kind === "page" || target.kind === "frame" ? target.pageId : null;
  const index = pageId
    ? (editor.document.handle?.pageIds.indexOf(pageId) ?? -1)
    : -1;
  return {
    destination: { intent, target, page: index >= 0 ? index + 1 : null },
    frame: intent.frame ? frame : null,
  };
}
