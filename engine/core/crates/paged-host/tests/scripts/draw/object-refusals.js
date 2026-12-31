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

// What each kind says of a read or a write that cannot be: an object that is
// not there or is of another kind, a property it does not have or keeps to
// itself, a value of another type, an object made or removed another way.

const a = square(100);
const text = paged.insertTextFrame(pid, [300, 100, 350, 300]);
await run("saveGraphicStyle", { targets: [a], name: "Look" });
await run("defineSymbol", { targets: [square(300)], name: "Box" });
await run("makePatternFromSelection", { targets: [square(500, 100, 40)] });
await run("makeGridRepeat", { targets: [square(100, 500, 20)] });
await run("blendSelected", { targets: [oval(100, 600), oval(300, 600)] });
await run("makeObjectsOnPath", {
  targets: [oval(400, 600), line([400, 700], [500, 700])],
});
await run("makeLivePaintGroup", { targets: [square(400), square(420, 120)] });
const [symbol] = await all("symbol");
await run("placeSymbolInstance", { symbol, x: 50, y: 50 });

const tried = async (what, work) => {
  try {
    say(what, "ran", await work());
  } catch (e) {
    say(what, e.code ?? null, e.message, e.index ?? null);
  }
};
const batch = async (op) => JSON.parse(await paged.batch([op]));
for (const [kind, property, fixed] of [
  ["path", "points", "pointCount"],
  ["appearance", "fills", "graphicStyleOverridden"],
  ["graphicStyle", "name", "linkedCount"],
  ["symbolInstance", "linked", "origin"],
  ["symbol", "name", "instanceCount"],
  ["pattern", "name", "sources"],
  ["repeat", "name", "instances"],
  ["blend", "name", "stepObjects"],
  ["objectsOnPath", "name", "objects"],
  ["livePaint", "name", "faces"],
]) {
  const [one] =
    kind === "path" || kind === "appearance"
      ? [`${of(kind)}/${a}`]
      : await all(kind);
  const none = `${of(kind)}/none`;
  const other = `${of(kind)}/${text}`;
  await tried(`${kind} get none`, () => get(none, property));
  await tried(`${kind} get other`, () => get(other, fixed));
  await tried(`${kind} get nothing`, () => get(one, "nothing"));
  await tried(`${kind} set none`, () => set(none, property, "x"));
  await tried(`${kind} set nothing`, () => set(one, "nothing", 1));
  await tried(`${kind} set fixed`, () => set(one, fixed, 1));
  await tried(`${kind} set wrong`, () => set(one, property, { x: 1 }));
  await tried(`${kind} delete none`, () =>
    batch({ op: "delete", address: none }),
  );
  await tried(`${kind} delete`, () => batch({ op: "delete", address: one }));
  await tried(`${kind} create`, () =>
    batch({ op: "create", kind: of(kind), props: {} }),
  );
}
