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

const a = square(100);
const own = `${of("path")}/${a}`;
say(
  await get(own, "pointCount"),
  await get(own, "contourCount"),
  await get(own, "subpathOpen"),
);
await set(own, "points[1].anchor", [250, 100]);
say((await get(own, "points[1]")).anchor);
for (const work of [
  () => paged.batch([{ op: "delete", address: own }]),
  () => paged.batch([{ op: "create", kind: of("blend"), props: {} }]),
  () => paged.get(own, "points[9]"),
]) {
  try {
    say(await work());
  } catch (e) {
    say(`${e.code}: ${e.message}`);
  }
}
