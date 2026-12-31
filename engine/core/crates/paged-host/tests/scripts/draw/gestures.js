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
say(
  await run("knife", {
    targets: [a],
    cut: [
      [50, 150],
      [250, 150],
    ],
  }),
  count(),
);
const l = line([300, 100], [400, 100]);
say(
  await run("scissorsAt", { targets: [l], point: [350, 100], tolerance: 3 }),
  count(),
);
const [b, c] = [square(100, 300), square(150, 350)];
say(
  await run("shapeBuild", {
    targets: [b, c],
    path: [
      [110, 310],
      [175, 375],
    ],
    mode: "keep",
  }),
  count(),
);
const [m, n] = [line([300, 300], [350, 300]), line([352, 300], [400, 300])];
say(
  await run("joinScrub", {
    targets: [m, n],
    path: [
      [345, 300],
      [355, 300],
    ],
    tolerance: 6,
  }),
);
const e = line([300, 400], [400, 400]);
say(
  await run("pathErase", {
    targets: [e],
    path: [
      [350, 380],
      [350, 420],
    ],
    width: 10,
  }),
);
const r = line([300, 500], [350, 500], [400, 500]);
say(
  await run("reshapeAt", {
    targets: [r],
    point: [350, 500],
    to: [350, 530],
    radius: 60,
    tolerance: 2,
  }),
);
say(await get(`${of("path")}/${r}`, "points[1].anchor"));
say(
  await run("liquifyStroke", {
    targets: [square(100, 500)],
    kind: "warp",
    path: [
      [100, 550],
      [130, 550],
    ],
    width: 60,
    height: 60,
  }),
);
say(
  await run("puppetWarp", {
    targets: [square(100, 650)],
    holds: [
      [100, 650],
      [100, 750],
    ],
    from: [200, 700],
    to: [220, 720],
    autoPins: 0,
  }),
);
say(
  await run("widthProfile", {
    targets: [line([300, 600], [400, 600])],
    widths: [0, 6, 0],
  }),
);
say(await no("widthProfile", { targets: [r], widths: [0, 0] }));
say(await no("widthProfile", { targets: [a], widths: [2, 4] }));
say(await no("knife", { targets: [a], cut: [[0, 0]] }));
