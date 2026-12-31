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

const [a, b] = [square(100, 100, 40), square(300, 100, 40)];
say(await run("blendSelected", { targets: [a, b], name: "Fade" }));
const [blend] = await all("blend");
say(
  await get(blend, "name"),
  (await get(blend, "keys")).length,
  (await get(blend, "stepObjects")).length > 0,
);
say(await run("updateBlend", { blend }));
const spine = line([100, 300], [200, 350], [300, 300]);
say(
  await run("replaceBlendSpine", { blend, targets: [spine] }),
  (await get(blend, "spine")) !== null,
);
say(
  await run("reverseBlendSpine", { blend }),
  await get(blend, "reverseSpine"),
);
say(
  await run("reverseBlendFrontToBack", { blend }),
  await get(blend, "reverseFrontToBack"),
);
say(await run("releaseBlend", { blend }), (await all("blend")).length);
await run("blendSelected", { targets: [a, b] });
const before = count();
say(
  await run("expandBlend", {}),
  count() === before,
  (await all("blend")).length,
);
const [c, d] = [square(100, 500, 20), oval(100, 600)];
const way = line([200, 600], [400, 600]);
say(await run("makeObjectsOnPath", { targets: [c, d, way], name: "Beads" }));
const [onPath] = await all("objectsOnPath");
say(
  await get(onPath, "name"),
  (await get(onPath, "objects")).length,
  (await get(onPath, "path")) !== null,
);
say(await run("updateObjectsOnPath", { onPath }));
say(
  await run("updateLinkedRecipes", { targets: [c] }),
  await run("updateLinkedRecipes", { all: true }),
);
say(await run("releaseObjectsOnPath", { onPath }));
await run("makeObjectsOnPath", { targets: [c, d, way] });
say(await run("expandObjectsOnPath", {}), (await all("objectsOnPath")).length);
say(await no("updateLinkedRecipes", { all: true }));
