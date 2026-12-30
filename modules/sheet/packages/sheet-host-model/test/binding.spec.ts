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

// sheet.plugin.binding.metadata: the frame binding as the editor reads it.
// `binding-corpus.json` is shared with the Rust side, which writes bindings and
// reads them too (`sheet-file/tests/it/page_binding.rs`): both must give the
// recorded answers.

import { describe, expect, it } from "bun:test";

import {
  BINDING_KEY,
  BINDING_VERSION,
  cellOfA1,
  contentHash,
  parseBinding,
  rangeTopLeft,
  themeSwatchId,
} from "../src";
import corpus from "./binding-corpus.json";

describe("sheet_plugin_binding_metadata", () => {
  it("the key is this plugin's own namespace, the version 2", () => {
    expect(BINDING_KEY).toBe("x-paged:media.paged.sheet");
    expect(BINDING_VERSION).toBe(2);
  });

  for (const { name, value, binding } of corpus.parse) {
    it(`reads ${name}`, () => {
      expect(parseBinding(value) as unknown).toEqual(binding);
      // What it reads, it reads the same again.
      expect(parseBinding(binding) as unknown).toEqual(binding);
    });
  }

  it("rangeTopLeft strips sheet prefixes and dollar signs", () => {
    for (const { range, cell } of corpus.topLeft)
      expect(rangeTopLeft(range)).toBe(cell);
  });

  it("contentHash is what the page modules record [sheet.plugin.persistence]", () => {
    for (const { content, hash } of corpus.hash)
      expect(contentHash(content)).toBe(hash);
    expect(new Set(corpus.hash.map((c) => c.hash)).size).toBe(
      corpus.hash.length,
    );
  });

  it("themeSwatchId names the swatch the page modules make", () => {
    for (const { facet, ref, id } of corpus.themeSwatch)
      expect(
        themeSwatchId(
          facet as "cellFill" | "cellText",
          ref as Parameters<typeof themeSwatchId>[1],
        ),
      ).toBe(id);
  });

  it("cellOfA1 reads zero-based row and column, and rejects cells outside the grid", () => {
    expect(cellOfA1("A1")).toEqual({ row: 0, col: 0 });
    expect(cellOfA1("$c$14")).toEqual({ row: 13, col: 2 });
    expect(cellOfA1("XFD1048576")).toEqual({ row: 1048575, col: 16383 });
    expect(cellOfA1("XFE1")).toBeNull();
    expect(cellOfA1("A0")).toBeNull();
    expect(cellOfA1("A1:B2")).toBeNull();
  });
});
