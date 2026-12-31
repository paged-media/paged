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

const [a, b] = [square(100), square(300)];
say(
  await run("envelopeMakeWithWarp", {
    targets: [a],
    style: "arc",
    horizontal: true,
    bendPct: 40,
    distortHPct: 0,
    distortVPct: 0,
  }),
);
say(await run("envelopeMakeWithMesh", { targets: [b], rows: 2, columns: 2 }));
say(await run("envelopeExpand", { targets: [a] }));
say(await run("expandAppearance", { targets: [b] }));
say(
  await run("envelopeMakeWithTopObject", {
    targets: [square(100, 400), oval(100, 520)],
  }),
);
for (const name of [
  "ShowGrid",
  "LockGrid",
  "UnlockGrid",
  "OnePoint",
  "ThreePoint",
  "TwoPoint",
])
  say(await run(`perspective${name}`));
say(await run("perspectiveSetPlane", { plane: "right" }));
const [c, d] = [square(400, 500, 40), square(450, 560, 40)];
say(await run("attachToPerspective", { targets: [c, d] }));
say(
  await run("moveOnPerspective", {
    targets: [c],
    from: [420, 520],
    to: [430, 525],
  }),
);
say(
  await run("releaseFromPerspective", { targets: [c, d] }),
  await run("releaseFromPerspective", { targets: [c] }),
);
say(
  await run("drawOnPerspective", {
    shape: "rectangle",
    from: [350, 400],
    to: [380, 430],
  }),
);
say(await run("perspectiveHideGrid", { page }));
