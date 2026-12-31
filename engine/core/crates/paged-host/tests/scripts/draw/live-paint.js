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

const [a, b] = [square(100), square(150, 150)];
say(await run("makeLivePaintGroup", { targets: [a, b], name: "Paint" }));
const [group] = await all("livePaint");
say(
  await get(group, "name"),
  (await get(group, "inputs")).length,
  await get(group, "faceCount"),
  await get(group, "gapSize"),
);
const read = (q) => JSON.parse(paged.lookup(q)).answer;
const { faces, edges } = read({
  kind: "livePaint",
  recipe: group.split("/").pop(),
});
say(faces.length, edges.length > 0);
say(
  await run("fillLivePaintFace", {
    group,
    faces: [faces[0].id],
    fill: "Color/Black",
  }),
  await get(group, "faceCount"),
);
say(
  await run("paintLivePaintEdge", {
    group,
    edges: [edges[0].id],
    stroke: "Color/Black",
    weight: 3,
  }),
  (await get(group, "edges")).length,
);
say(
  await run("setLivePaintGapSize", { group, size: 5 }),
  await get(group, "gapSize"),
);
say(await run("regenerateLivePaint", { group }));
say(await no("closeLivePaintGap", { group }));
say(
  await run("deleteLivePaintFace", { group, faces: [faces[0].id] }),
  await get(group, "faceCount"),
);
say(await run("releaseLivePaint", {}), (await all("livePaint")).length);
say(await no("releaseLivePaint", {}));

// Two lines round a square, 4 pt apart at one corner: the size bridges the gap,
// the command closes it in the paths.
const two = [
  line([100, 400], [200, 400], [200, 500]),
  line([200, 500], [100, 500], [100, 404]),
];
await run("makeLivePaintGroup", { targets: two, name: "Ajar" });
const [ajar] = await all("livePaint");
await run("setLivePaintGapSize", { group: ajar, size: 5 });
const seen = () => read({ kind: "livePaint", recipe: ajar.split("/").pop() });
const gaps = () => seen().gaps.filter((g) => g.bridged).length;
say(
  seen().faces.length,
  gaps(),
  await run("closeLivePaintGap", { group: ajar }),
  gaps(),
);
