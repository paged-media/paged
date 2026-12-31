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

const a = square(100, 100, 40);
say(await run("makePatternFromSelection", { targets: [a], name: "Dots" }));
const [pattern] = await all("pattern");
say(await get(pattern, "name"), (await get(pattern, "sources")).length);
say(await run("editPatternField", { pattern }));
const swatch = await run("savePatternSwatch", {
  pattern,
  name: "Dots",
  exit: false,
});
say(
  swatch.startsWith("Pattern/"),
  (await run("savePatternSwatch", { pattern, name: "", exit: false })) ===
    swatch,
);
say(await run("deletePatternTiles", { pattern }), count());
await run("makePatternFromSelection", { targets: [a] });
say(
  await run("releasePatternField", {}),
  count() > 1,
  (await all("pattern")).length,
);
for (const kind of ["Radial", "Grid", "Mirror"]) {
  const s = square(300, 300, 30);
  const before = count();
  say(await run(`make${kind}Repeat`, { targets: [s] }), count() > before);
  const [repeat] = await all("repeat");
  say(
    await get(repeat, "kind"),
    (await get(repeat, "instances")).length,
    await get(repeat, "clipFrame"),
  );
  await set(repeat, "name", `The ${kind}`);
  say(await run("updateRepeat", { repeat }), await get(repeat, "name"));
  say(
    await run(kind === "Grid" ? "expandRepeat" : "releaseRepeat", { repeat }),
    count() - before,
  );
}
await run("makeRadialRepeat", { targets: [square(300, 500, 30)] });
const [repeat] = await all("repeat");
const were = (await get(repeat, "instances")).length;
await set(repeat, "count", 12);
say(were, (await get(repeat, "instances")).length);
say(await no("makeGridRepeat", { targets: [] }));
