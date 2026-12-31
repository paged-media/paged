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

const [a, b] = [square(100), square(150)];
const open = line([100, 400], [200, 400], [200, 500]);
say(
  await run("outlineStroke", {
    targets: [square(300)],
    width: 4,
    cap: "butt",
    join: "miter",
    miterLimit: 4,
  }),
);
say(
  await run("offsetPath", {
    targets: [square(300)],
    delta: 5,
    join: "miter",
    miterLimit: 4,
  }),
);
say(
  await run("simplifyPath", { targets: [open], tolerance: 1, cornerAngle: 30 }),
);
say(await run("reversePathDirection", { targets: [open] }));
say(await get(`${of("path")}/${open}`, "points[0].anchor"));
say(
  await run("makeCompoundPath", { targets: [a, b] }),
  (await all("path")).length,
);
say(
  await run("releaseCompoundPath", { targets: [a] }),
  (await all("path")).length,
);
const [l, m] = [line([100, 600], [150, 600]), line([160, 604], [200, 604])];
say(await run("averageEndpoints", { targets: [l, m] }));
say(
  await run("joinEndpoints", { targets: [l, m] }),
  await get(`${of("path")}/${l}`, "pointCount"),
);
say(
  await run("closePath", { targets: [open] }),
  await get(`${of("path")}/${open}`, "subpathOpen"),
);
say(await no("outlineStroke", { targets: [], width: 4 }));
say(await no("joinEndpoints", { targets: [a, l] }));
say(await no("reversePathDirection", { targets: ["polygon:none"] }));
