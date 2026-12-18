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

// The `paged.insert.*` command ids.

export const PAGED_INSERT_TEXT_FRAME = "paged.insert.textFrame";
export const PAGED_INSERT_RECTANGLE = "paged.insert.rectangle";
export const PAGED_INSERT_ELLIPSE = "paged.insert.ellipse";
export const PAGED_INSERT_LINE = "paged.insert.line";
export const PAGED_INSERT_TABLE = "paged.insert.table";
export const PAGED_INSERT_PLACE_IMAGE = "paged.insert.placeImage";
export const PAGED_INSERT_GENERATE_IMAGE = "paged.insert.generateImage";
export const PAGED_INSERT_NEW_PAGE = "paged.insert.newPage";
export const PAGED_INSERT_DELETE_PAGE = "paged.insert.deletePage";
/** New pages after the last one (the Pages module's Append, Direct Layout
 *  15.01); `{ count, master }` as Add page's. */
export const PAGED_INSERT_APPEND_PAGE = "paged.insert.appendPage";
/** Engine ADR 1312 — Document Setup's Facing pages, as a command:
 *  `{ facing }` sets it, no payload toggles it. */
export const PAGED_INSERT_FACING_PAGES = "paged.insert.facingPages";

/** Attribution the insert layer publishes diagnostics under. */
export const INSERT_DIAGNOSTIC_SOURCE = "paged.insert";
