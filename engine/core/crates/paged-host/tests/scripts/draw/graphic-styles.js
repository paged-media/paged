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

const [a, b, c] = [square(100), square(250), square(400)];
paged.set(a, "frameFillColor", "Color/Black");
say(await run("saveGraphicStyle", { targets: [a], name: "Dark" }));
const [style] = await all("graphicStyle");
say(
  await get(style, "name"),
  await get(style, "fills"),
  await get(style, "linkedCount"),
);
say(
  await run("applyGraphicStyle", { targets: [b], style }),
  (await get(`${of("appearance")}/${b}`, "graphicStyle")) === style,
);
await set(`${of("appearance")}/${b}`, "strokes", [
  { color: "Color/Black", weight: 3, opacity: 100, blendMode: "Normal" },
]);
say(
  await get(`${of("appearance")}/${b}`, "graphicStyleOverridden"),
  await get(`${of("appearance")}/${b}`, "strokes"),
);
say(
  await run("redefineGraphicStyle", { targets: [b], style }),
  await get(style, "strokes"),
);
say(
  await run("renameGraphicStyle", { style, name: "Night" }),
  await get(style, "name"),
);
const file = await run("exportGraphicStyles", { styles: [style] });
say(JSON.parse(file).styles.length);
say(
  (await run("importGraphicStyles", { json: file })).length,
  (await all("graphicStyle")).length,
);
const merged = await run("mergeGraphicStyles", {
  styles: await all("graphicStyle"),
  name: "Both",
});
say(await get(`${of("graphicStyle")}/${merged}`, "name"));
say(
  await run("breakGraphicStyleLink", { targets: [b] }),
  await get(`${of("appearance")}/${b}`, "graphicStyle"),
);
const [made] = JSON.parse(
  await paged.batch([
    {
      op: "create",
      kind: of("graphicStyle"),
      props: {
        name: "New",
        fills: [
          {
            color: "Color/Black",
            tint: 100,
            opacity: 100,
            blendMode: "Normal",
          },
        ],
      },
    },
  ]),
);
say(made.ok, (await all("graphicStyle")).length);
await set(`${of("appearance")}/${c}`, "graphicStyle", style);
say(
  await run("deleteGraphicStyle", { style }),
  (await all("graphicStyle")).includes(style),
);
say(await no("applyGraphicStyle", { targets: [c], style }));
say(await no("applyGraphicStyle", { targets: [c], style: "" }));
