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

// THE TARGET-TYPED COMMANDS (Direct Layout MN-3): what the brief's menus
// and its context menus on a text range, a picture, selected objects, a
// table cell and a page name, as registered commands. Each says, when it
// does not apply, why (editor ADR 1218); where its rows sit is the
// placement tables' and the context menus' (shell chrome/menu/placement,
// canvas-context-menu.tsx), which place them by id.

import type {
  CommandContribution,
  FeatureStore,
  RouteContribution,
} from "@paged-media/shell";
import { placed } from "@paged-media/shell";
import type { Role } from "@paged-media/client";

import type { TargetCommandDeps } from "./deps";
import { buildPageCommands } from "./page";
import { buildPictureCommands } from "./picture";
import { buildTableCommands } from "./table";
import {
  TEXT_COMMAND_IDS,
  buildTextTargetCommands,
  mayAuthorTemplates,
} from "./text";

export type { TargetCommandDeps, TargetReport } from "./deps";
export {
  TEXT_COMMAND_IDS,
  applyTextStyle,
  clearLocalOverrides,
  localOverridePaths,
  mayAuthorTemplates,
  styleChoices,
  type StyleChoice,
} from "./text";
export { PICTURE_COMMAND_IDS, fitPictures, type PictureFit } from "./picture";
export {
  TABLE_COMMAND_IDS,
  applyCellStyle,
  cellOfPayload,
  cellStyleChoices,
  distributeColumns,
  fitRowToContent,
  liveTableCell,
  tableCellLabel,
  tableLineMutation,
  tableLineOp,
  type CellStyleChoice,
  type TableCellTarget,
  type TableLineOp,
} from "./table";
export { PAGE_COMMAND_IDS, pageOfPayload } from "./page";

/** The Problems panel's source id for these commands. */
export const TARGET_DIAGNOSTIC_SOURCE = "paged.target";

/** The menu bar's rows of these commands (the rest sit in the context
 *  menus): Type ▸ Clear local overrides (the brief's 08.05). */
export const TARGET_MENU_ITEMS: RouteContribution[] = [
  placed(TEXT_COMMAND_IDS.clearLocalOverrides),
];

/** Every target-typed command, one table. */
export function buildTargetCommands(
  deps: TargetCommandDeps,
): CommandContribution[] {
  return [
    ...buildTextTargetCommands(deps),
    ...buildPictureCommands(deps),
    ...buildTableCommands(deps),
    ...buildPageCommands(deps),
  ];
}

/** "Make text editable" belongs to who may author a template: a filler's
 *  or a viewer's editor does not offer it at all (hidden, not greyed: the
 *  menus, the palette and the context menu leave out a command the editor
 *  does not offer). The rule follows the session's role as it changes
 *  (an author previewing as a filler loses it until the preview ends);
 *  it narrows what the rules before it allow, never widens it. Returns
 *  its disposer. */
export function templateAuthorFeature(
  features: Pick<FeatureStore, "set" | "reset">,
  role: { get(): Role; subscribe(listener: () => void): () => void },
): () => void {
  // A pattern of its own (the trailing `*` matches the id alone), so its
  // reset takes this rule away and never a profile's or a host's.
  const id = `command:${TEXT_COMMAND_IDS.makeTextEditable}*` as const;
  const rule = ({ previous }: { previous: boolean }) =>
    previous && mayAuthorTemplates(role.get());
  features.set(id, rule);
  // A rule change is what makes every surface read the commands again.
  const unsubscribe = role.subscribe(() => {
    features.reset(id);
    features.set(id, rule);
  });
  return () => {
    unsubscribe();
    features.reset(id);
  };
}
