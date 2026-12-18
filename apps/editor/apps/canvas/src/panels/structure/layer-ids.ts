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

// The Layers panel's ids: the panel's and its commands'. A module of its
// own, so the tree and the panel share them without importing each other.

export const LAYERS_PANEL_ID = "paged.layers";

export const LAYERS_REORDER_COMMAND = "paged.layers.reorder";
export const LAYERS_ASSIGN_SELECTION_COMMAND = "paged.layers.assignSelection";
export const LAYERS_TOGGLE_PRINTABLE_COMMAND = "paged.layers.togglePrintable";
export const LAYERS_RENAME_COMMAND = "paged.layers.rename";
export const LAYERS_TOGGLE_VISIBLE_COMMAND = "paged.layers.toggleVisible";
export const LAYERS_TOGGLE_LOCKED_COMMAND = "paged.layers.toggleLocked";
export const LAYERS_REMOVE_COMMAND = "paged.layers.remove";
export const LAYERS_ADD_COMMAND = "paged.layers.add";
