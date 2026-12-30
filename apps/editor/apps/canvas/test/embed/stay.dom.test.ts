/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// One editor per element (embed/stay.ts): the one asked for last stays, the
// one before it is disposed and its `createEditor` rejects with `replaced`.

import { expect, test } from "bun:test";

import { isEditorError } from "../../src/embed/errors";
import { enter } from "../../src/embed/stay";

const element = () => document.createElement("div");
const why = (p: Promise<unknown>) => p.then(String, (e: unknown) => e);

test("a second editor in the element: the first leaves before the second mounts", async () => {
  const el = element();
  const log: string[] = [];
  const a = enter(el);
  a.take(() => log.push("a leaves"));
  const b = enter(el);
  b.take(() => log.push("b leaves"));
  expect(log).toEqual(["a leaves"]);
  const refused = await why(a.replaced);
  expect(isEditorError(refused)).toBe(true);
  expect(refused).toMatchObject({ code: "replaced" });
  // What the first still had to do ends there.
  expect(() => a.check()).toThrow("Another editor");
  expect(() => b.check()).not.toThrow();
});

test("the last one asked for stays, also when an earlier one took longer to load", () => {
  const el = element();
  const slow = enter(el);
  const last = enter(el);
  let gone = false;
  last.take(() => (gone = true));
  expect(() => slow.take(() => {})).toThrow("Another editor");
  expect(gone).toBe(false);
});

test("an element whose editor was disposed is free; one elsewhere is not touched", () => {
  const el = element();
  let left = 0;
  const a = enter(el);
  a.take(() => (left += 1));
  enter(element()).take(() => {});
  a.left();
  enter(el).take(() => {});
  expect(left).toBe(0);
});
