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

// Shapes on a page, and short names for a call and for what refuses one: what
// the scripts beside this one start with.

const pid = JSON.parse(paged.pages())[0].selfId;
const page = `page:${pid}`;
const corner = ([x, y]) => ({ anchor: [x, y], left: [x, y], right: [x, y] });
const path = (points, open) => paged.insertPath(pid, points.map(corner), open);
const square = (x, y = 100, s = 100) =>
  path(
    [
      [x, y],
      [x + s, y],
      [x + s, y + s],
      [x, y + s],
    ],
    false,
  );
const line = (...points) => path(points, true);
const oval = (x, y) => paged.insertOval(pid, [y, x, y + 60, x + 60]);
const run = async (id, args) =>
  JSON.parse(await paged.invoke(`media.paged.draw.command.${id}`, args ?? {}));
const no = async (id, args = {}) => {
  try {
    await run(id, args);
  } catch (e) {
    return e.message;
  }
  return "ran";
};
const of = (kind) => `plugin:media.paged.draw/${kind}`;
const all = async (kind) => JSON.parse(await paged.query(of(kind)));
const get = async (address, path) => JSON.parse(await paged.get(address, path));
const set = async (address, path, value) => paged.set(address, path, value);
const count = () => JSON.parse(paged.query("frame")).length;
const say = (...values) =>
  console.log(values.map((v) => JSON.stringify(v)).join(" "));
