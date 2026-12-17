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

import type { MenuItemContribution } from "@paged-media/shell";
import {
  PAGED_INSERT_DELETE_PAGE,
  PAGED_INSERT_ELLIPSE,
  PAGED_INSERT_LINE,
  PAGED_INSERT_NEW_PAGE,
  PAGED_INSERT_PLACE_IMAGE,
  PAGED_INSERT_RECTANGLE,
  PAGED_INSERT_TABLE,
  PAGED_INSERT_TEXT_FRAME,
} from "./ids";
import { insertApplies } from "./guards";
import { PLUGIN_INSERT_ENTRIES, pluginInsert } from "./plugin-inserts";

/** Menu projection. The five object inserts head the Object menu
 *  (group "insert", above the arrange/group blocks); "Place…" takes
 *  the File slot its `soon` seam held (order 40, group "place" —
 *  the seam in `cockpit-menus.ts` is retired by this layer, the
 *  honest-stub convention doing its job); "Add page" heads Layout.
 *  Each item carries the same `when` as its command so the menu greys
 *  where the palette hides. */

export const INSERT_MENU_ITEMS: MenuItemContribution[] = [
  // Not an insert — it rode in the plugin-courtesy table (group
  // "insert-plugin") for want of a home. Help's learning group is it.
  {
    path: "Help/Keyboard shortcuts",
    command: "paged.panel.show.paged.keyboard-shortcuts",
    order: 20,
    group: "learn",
  },
  {
    path: "Object/Insert text frame",
    command: PAGED_INSERT_TEXT_FRAME,
    icon: "tool-type",
    order: 1,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert rectangle",
    command: PAGED_INSERT_RECTANGLE,
    icon: "tool-rectangle",
    order: 2,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert ellipse",
    command: PAGED_INSERT_ELLIPSE,
    icon: "tool-ellipse",
    order: 3,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert line",
    command: PAGED_INSERT_LINE,
    icon: "tool-line",
    order: 4,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "Object/Insert table",
    command: PAGED_INSERT_TABLE,
    icon: "ui-grid-cols",
    order: 5,
    group: "insert",
    when: insertApplies,
  },
  {
    path: "File/Place…",
    command: PAGED_INSERT_PLACE_IMAGE,
    icon: "tool-rectangleFrame",
    order: 40,
    group: "place",
    when: insertApplies,
  },
  {
    path: "Layout/Add page",
    command: PAGED_INSERT_NEW_PAGE,
    icon: "ui-plus",
    order: 5,
    group: "pages",
    when: insertApplies,
  },
  {
    path: "Layout/Delete page",
    command: PAGED_INSERT_DELETE_PAGE,
    icon: "ui-minus",
    order: 6,
    group: "pages",
    when: insertApplies,
  },
  ...PLUGIN_INSERT_ENTRIES.map((e) => ({
    path: e.path,
    command: e.command,
    order: e.order,
    group: "insert-plugin",
    when: pluginInsert(e.command),
    icon: e.icon,
  })),
];
