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

// A design constraint's repair (editor ADR 1233, engine ADR 1533): the
// engine moves what its measurement found out of place, one undo step. Only
// ever on the user's click.

import type { PagedEditor } from "@paged-media/shell";

/** Repair the constraint `id`. True when the engine moved something. */
export async function repairConstraint(
  paged: PagedEditor,
  id: string,
): Promise<boolean> {
  const reply = await paged.client.mutate({
    op: "repairConstraint",
    args: { constraintId: id },
  });
  return reply.kind === "mutationApplied";
}
