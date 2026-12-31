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

const [a, l] = [square(100), line([100, 300], [300, 300])];
paged.set(a, "frameFillColor", "Color/Black");
say(await run("applyBrush", { targets: [l], brush: "dots" }));
const dots = {
  scalePct: 150,
  spacingPct: 100,
  scatterPct: 50,
  rotateDeg: 0,
  rotateVariationDeg: 0,
  sizeMinPct: 100,
  tileAspect: 1,
  bristles: 20,
  bristleThicknessPct: 5,
};
say(await run("brushOptions", { targets: [l], ...dots }));
say(await no("brushOptions", { targets: [l], ...dots, scalePct: 0 }));
say(await run("applyWidthProfile", { targets: [l], profile: "lens" }));
say(
  await run("applyWidthProfile", {
    targets: [l],
    points: [
      [0, 1],
      [1, 3],
    ],
  }),
);
say(await run("removeBrush", { targets: [l] }));
say(await run("newBrush", { targets: [a], type: "art", name: "Mine" }));
say(await no("applyBrush", { targets: [l], brush: "nope" }));
await paged.invoke("core.createSwatch", {
  spec: {
    selfId: "Color/teal",
    name: "Teal",
    space: "RGB",
    value: [0, 128, 128],
  },
});
paged.set(a, "frameFillColor", "Color/teal");
say(
  await run("recolorArtwork", {
    targets: [a],
    mode: "map",
    map: [{ from: "Color/teal", to: "#ff0000" }],
    recolorNeutrals: true,
  }),
  await get(a, "frameFillColor"),
);
const picture = await run("rasterize", {
  targets: [a],
  ppi: 72,
  background: "transparent",
});
const [placed] = JSON.parse(paged.query("frame")).slice(-1);
say(picture.kind, count());
const other = square(300);
paged.set(other, "frameFillColor", "Color/Black");
const paper = await run("rasterize", {
  targets: [other],
  ppi: 144,
  background: "paper",
});
const made = `${paper.kind}:${paper.id}`;
const how = {
  colorPrecision: 6,
  filterSpeckle: 4,
  layerDifference: 16,
  bwThreshold: 128,
  cornerThresholdDeg: 60,
  segmentLength: 4,
  spliceThresholdDeg: 45,
  maxIterations: 10,
  maxRegions: 1500,
  maxTracePixels: 1000000,
  maxColors: 6,
};
say(await no("imageTrace", { targets: [made], mode: "bw" }));
say(await run("imageTrace", { targets: [made], ...how, mode: "bw" }), count());
say(
  await run("retraceImage", { targets: [made], ...how, mode: "color" }),
  count(),
);
say((await all("path")).length);
say(await no("retraceImage", { targets: [l] }));
say(await no("imageTrace", { targets: [l] }));
