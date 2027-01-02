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

// Enter in a list item with nothing in it ends the list, as in a word
// processor (editor ADR 1267, decision 16).

import type { CanvasClient, ContentSelection } from "@paged-media/client";
import { listOff } from "@paged-media/helpers";

import { textDoorOf } from "../../commands/text-format-commands";

const LISTS: readonly unknown[] = ["BulletList", "NumberedList"];

/** Take the caret's paragraph out of its list, if it is an empty item:
 *  whether it was. */
export async function endEmptyListItem(
  client: CanvasClient,
  sel: ContentSelection,
): Promise<boolean> {
  if (sel.start !== sel.end) return false;
  const at = await client.paragraphBounds(sel.storyId, sel.start, sel.cell);
  if (!at || at.start !== at.end) return false;
  const door = textDoorOf({ client, getSelection: () => sel });
  if (!LISTS.includes(await door.read("paragraphListType"))) return false;
  return (
    await door.format(listOff(await door.read("paragraphFirstLineIndent")))
  ).applied;
}
