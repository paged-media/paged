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

// Delete: the selection as one operation.

import type { ObjectCommandDeps } from "../deps";
import { blockedByEditContext, refusalOf, refused } from "../report";
import { isPageItem } from "../plans/tree";

/**
 * Delete every selected page item as one undo step, which brings all of
 * them back at the z slots they left (engine ADR 1528, `deleteItems`): a
 * group with its members, a frame with what is pasted into it, and a group
 * the delete empties. Afterwards the selection is empty.
 *
 * What the engine refuses (an item it cannot resolve, a locked one, one
 * pasted into a container that stays) deletes nothing and is reported in
 * its words.
 */
export async function deleteSelection(deps: ObjectCommandDeps): Promise<void> {
  if (blockedByEditContext(deps, "Delete")) return;
  const items = deps.getSelection().filter(isPageItem);
  if (items.length === 0) return;
  const reply = await deps.client.mutate({
    op: "deleteItems",
    args: { items },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Delete", refusal));
    return;
  }

  await deps.setSelection([]);
}
