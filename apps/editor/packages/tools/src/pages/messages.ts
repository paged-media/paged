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

// The words of the Page and Artboard tools (Direct Layout 09.04, 09.05,
// 10.01): their bar readouts, what they write on the canvas before a page
// changes, and what their modifiers do.

import { defineMessages } from "@paged-media/strings";

export const PAGE_TOOL = defineMessages("tools.page", {
  page: "Page",
  pageOf: "{page} of {count}",
  /** The highlighted page, named on the canvas: its folio and size. */
  pageLabel: "Page {page} · {size}",
  insertAfter: "Insert after {page}",
  altInsert: "Insert a page after",
});

export const ARTBOARD_TOOL = defineMessages("tools.artboard", {
  board: "Board",
  defaultName: "Artboard {n}",
  snap: "Snap to boards",
  move: "Move",
  resize: "Resize",
  newBoard: "New board",
  duplicate: "Duplicate",
  oneAxis: "One axis",
});
