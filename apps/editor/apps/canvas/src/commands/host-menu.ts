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

// The menu rows the canvas app registers: every module's rows, in the order
// the app registers them. The app (`registerCanvasCommands`) and the menu
// tree's snapshot (test/shell/menu-tree.dom.test.tsx) read this one list.

import type { MenuRegistrable } from "@paged-media/shell";

import { ASSET_EXPORT_MENU_ITEMS } from "../asset-export/commands";
import { CONSTRAINT_MENU_ITEMS } from "../constraints/add-constraint";
import { FIND_MENU_ITEMS } from "../find/find-commands";
import { GLOBAL_LIGHT_MENU_ITEMS } from "../panels/appearance/global-light-dialog";
import { INSERT_TABLE_DIALOG_MENU_ITEMS } from "./insert/table-dialog";
import { BATCH_MENU_ITEMS } from "../panels/automation/batch-dialog";
import { OPEN_AS_TEMPLATE_MENU_ITEMS } from "../panels/data/template/open-as-template-dialog";
import { TRANSFORM_EACH_MENU_ITEMS } from "../panels/geometry/transform-each-dialog";
import { A11Y_MENU_ITEMS } from "./a11y-commands";
import { APP_MENU_ITEMS } from "./app";
import { APPEARANCE_MENU_ITEMS } from "./appearance-commands";
import { BARCODE_MENU_ITEMS } from "./barcode-commands";
import { CLIPBOARD_MENU_ITEMS } from "./clipboard-commands";
import { COCKPIT_MENU_SEAMS } from "./cockpit-menus";
import { CORE_COMMAND_MENU_ITEMS } from "./core-command-entries";
import { CORNER_MENU_ITEMS } from "./corner-commands";
import { buildEffectMenuItems } from "./effect-menu";
import { INSERT_MENU_ITEMS } from "./insert";
import { OBJECT_MENU_ITEMS } from "./object";
import { PATHFINDER_MENU_ITEMS } from "./pathfinder-commands";
import { REFERENCE_MENU_ITEMS } from "./reference-commands";
import { REFLECT_MENU_ITEMS } from "./reflect-commands";
import { SELECT_ALL_MENU_ITEM } from "./select-all";
import { STAR_MENU_ITEMS } from "./star-commands";
import { STROKE_DASH_MENU_ITEMS } from "./stroke-dash-commands";
import { SVG_MENU_ITEMS } from "./svg-commands";
import { TARGET_MENU_ITEMS } from "./target-commands";
import { TEXT_FORMAT_MENU_ITEMS } from "./text-format-state";
import { VIEW_MENU_ITEMS } from "./view-commands";

/** The canvas app's menu rows, before the profile keeps its menus. */
export function hostMenuRows(): MenuRegistrable[] {
  return [
    ...APP_MENU_ITEMS,
    SELECT_ALL_MENU_ITEM,
    ...FIND_MENU_ITEMS,
    ...CLIPBOARD_MENU_ITEMS,
    ...SVG_MENU_ITEMS,
    ...ASSET_EXPORT_MENU_ITEMS,
    ...OBJECT_MENU_ITEMS,
    ...CONSTRAINT_MENU_ITEMS,
    ...PATHFINDER_MENU_ITEMS,
    ...CORNER_MENU_ITEMS,
    ...TEXT_FORMAT_MENU_ITEMS,
    ...TARGET_MENU_ITEMS,
    ...REFERENCE_MENU_ITEMS,
    ...APPEARANCE_MENU_ITEMS,
    ...STROKE_DASH_MENU_ITEMS,
    ...INSERT_MENU_ITEMS,
    ...STAR_MENU_ITEMS,
    ...BARCODE_MENU_ITEMS,
    ...CORE_COMMAND_MENU_ITEMS,
    ...GLOBAL_LIGHT_MENU_ITEMS,
    ...INSERT_TABLE_DIALOG_MENU_ITEMS,
    ...buildEffectMenuItems(),
    ...TRANSFORM_EACH_MENU_ITEMS,
    ...REFLECT_MENU_ITEMS,
    ...BATCH_MENU_ITEMS,
    ...VIEW_MENU_ITEMS,
    ...OPEN_AS_TEMPLATE_MENU_ITEMS,
    ...A11Y_MENU_ITEMS,
    ...COCKPIT_MENU_SEAMS,
  ];
}
