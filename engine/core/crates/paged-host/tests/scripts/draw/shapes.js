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

say(
  await run("insertArc", {
    cx: 200,
    cy: 200,
    rx: 50,
    ry: 40,
    startAngleDeg: 0,
    sweepDeg: 90,
    closed: true,
  }),
);
say(
  await run("insertSpiral", {
    cx: 200,
    cy: 300,
    r0: 50,
    decay: 0.8,
    turns: 3,
    segmentsPerTurn: 4,
  }),
);
say(
  await run("insertRectGrid", {
    x: 100,
    y: 400,
    width: 100,
    height: 60,
    rows: 2,
    cols: 3,
  }),
);
say(
  await run("insertPolarGrid", {
    cx: 400,
    cy: 400,
    r: 50,
    rings: 2,
    radials: 6,
  }),
);
const before = count();
say(
  await run("insertFlare", {
    cx: 300,
    cy: 600,
    centreRadius: 20,
    haloScale: 2,
    rays: 6,
    rayLength: 60,
    rings: 3,
    endX: 400,
    endY: 700,
    ringRadius: 12,
  }),
);
say(count() > before);
const f = square(100);
say(
  await run("fillGradientLinear", { targets: [f] }),
  await get(f, "frameFillColor"),
);
say(
  await run("fillGradientRadial", { targets: [f] }),
  await get(f, "frameFillColor"),
);
