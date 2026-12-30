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
// What the editor says of a web frame is what a command line says of it
// (web ADR 420): web-render's `words.json` is the English of the bundle's
// own messages.

import { expect, it } from "bun:test";

import { englishSource } from "@paged-media/strings";

import words from "../../web-render/src/words.json";
import "../src/bake";
import "../src/bake-to-document";
import "../src/engine-inputs";

it("the words of a host without an editor are the editor's", () => {
  const english = englishSource();
  const said = Object.keys(words).map((key) => [key, english[key]]);
  expect(Object.fromEntries(said)).toEqual(words);
});
