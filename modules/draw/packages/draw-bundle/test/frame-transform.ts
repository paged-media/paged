/*
 * This file is part of paged (https://paged.media).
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

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import type { Affine } from "@paged-media/vector-geometry";

/** The write that gives an item `matrix` as its transform. */
export const frameTransformMutationFor = (
  elementId: ElementId,
  matrix: Affine,
): Mutation => ({
  op: "setElementProperty",
  args: {
    elementId,
    path: "frameTransform",
    value: { type: "transform", value: [...matrix] },
  },
});
