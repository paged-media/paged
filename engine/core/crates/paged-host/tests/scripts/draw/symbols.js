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

const [a, b] = [square(100), oval(300, 100)];
say(
  await run("defineSymbol", { targets: [a], name: "Box" }),
  await run("defineSymbol", { targets: [b] }),
);
const [box, round] = await all("symbol");
say(
  await get(box, "name"),
  await get(round, "name"),
  await get(box, "bounds"),
  await get(box, "instanceCount"),
);
say(await run("placeSymbolInstance", { symbol: round, x: 300, y: 400 }));
const [j] = await all("symbolInstance");
say(await run("placeSymbolInstance", { symbol: box, x: 100, y: 400 }));
const i = (await all("symbolInstance")).find((k) => k !== j);
say(
  (await get(i, "symbol")) === box,
  await get(j, "origin"),
  await get(j, "leaves"),
);
const at = `instance:${j.split("/").pop()}`;
say(
  await run("replaceSymbol", { targets: [at], symbol: box }),
  await get(box, "instanceCount"),
);
say(await run("resetSymbolTransform", { targets: [at] }));
say(
  await run("symbolOptions", {
    symbol: box,
    name: "Card",
    nineSlice: [10, 10, 10, 10],
  }),
  await get(box, "name"),
);
say(
  await run("renameSymbol", { symbol: box, name: "Tile" }),
  await get(box, "name"),
);
say(await run("redefineSymbol", { symbol: box, targets: [square(400)] }));
await set(i, "linked", false);
say(
  await run("breakSymbolLink", { targets: [at] }),
  await get(box, "instanceCount"),
);
say(await run("deleteSymbol", { symbol: round }), (await all("symbol")).length);
say(await no("placeSymbolInstance", { symbol: "Symbol/none", x: 0, y: 0 }));
say(await no("replaceSymbol", { targets: [a], symbol: box }));
