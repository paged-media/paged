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

import { t } from "@paged-media/strings";

import type { LayerInfo } from "./engine";
import type { S as Words } from "./session-status";

/** What the status says of a finished crop: its size and angle, or the type
 *  layers it made pixels (a perspective crop does: no text can be laid out
 *  in perspective). */
export function cropStatus(
  words: typeof Words,
  size: { width: number; height: number },
  angle: number,
  before: readonly LayerInfo[],
  after: readonly LayerInfo[],
): string {
  const { width, height } = size;
  const now = new Map(after.map((l) => [l.id, l.kind]));
  const pixels = before.filter(
    (l) => l.kind === "type" && now.get(l.id) === "pixels",
  );
  if (pixels.length > 0)
    return t(words.croppedType, {
      layers: pixels.map((l) => l.name).join(", "),
    });
  return angle !== 0
    ? t(words.croppedStraightened, { width, height, angle })
    : t(words.cropped, { width, height });
}
