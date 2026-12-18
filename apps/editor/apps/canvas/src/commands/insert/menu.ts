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

// The insert layer's menu rows.

import type { RouteContribution } from "@paged-media/shell";
import { placed } from "@paged-media/shell";
import {
  PAGED_INSERT_APPEND_PAGE,
  PAGED_INSERT_DELETE_PAGE,
  PAGED_INSERT_ELLIPSE,
  PAGED_INSERT_LINE,
  PAGED_INSERT_NEW_PAGE,
  PAGED_INSERT_PLACE_IMAGE,
  PAGED_INSERT_RECTANGLE,
  PAGED_INSERT_TEXT_FRAME,
} from "./ids";
import { insertApplies } from "./guards";
import { deletePageApplies, deletePagesLabel, insertAfterLabel } from "./pages";
import { PLUGIN_INSERT_COMMANDS, pluginInsert } from "./plugin-inserts";

/** Menu projection. The inserts sit in Insert (the brief's 08.03); Place
 *  image… in File and in Insert; "Add page" and "Delete pages…" in Layout.
 *  Each item carries the same `when` as its command so the menu greys
 *  where the palette hides. */

export const INSERT_MENU_ITEMS: RouteContribution[] = [
  // Not an insert — it rode in the plugin-courtesy table (group
  // "insert-plugin") for want of a home. Help's learning group is it.
  placed("paged.panel.show.paged.keyboard-shortcuts"),
  placed(PAGED_INSERT_TEXT_FRAME, { when: insertApplies }),
  placed(PAGED_INSERT_RECTANGLE, { when: insertApplies }),
  placed(PAGED_INSERT_ELLIPSE, { when: insertApplies }),
  placed(PAGED_INSERT_LINE, { when: insertApplies }),
  placed(PAGED_INSERT_PLACE_IMAGE, { when: insertApplies }),
  // The brief's 08.03: Insert ▸ Place image…, a second route to File's.
  placed(PAGED_INSERT_PLACE_IMAGE, { when: insertApplies }, "insert"),
  // Direct Layout 15.01 — "Insert page after 7": the row names the page
  // it acts on, the one the Pages module's footer and the key act on.
  placed(PAGED_INSERT_NEW_PAGE, {
    when: insertApplies,
    labelFor: insertAfterLabel,
  }),
  placed(PAGED_INSERT_APPEND_PAGE, { when: insertApplies }),
  // Direct Layout 18.18 — unavailable in a one-page document; 08.06 —
  // "Delete pages 6–7…": the row names the pages it acts on.
  placed(PAGED_INSERT_DELETE_PAGE, {
    when: (state) => insertApplies(state) && deletePageApplies(state),
    labelFor: deletePagesLabel,
  }),
  ...PLUGIN_INSERT_COMMANDS.map((command) =>
    placed(command, { when: pluginInsert(command) }),
  ),
];
