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

// The library on disk around a failed import: the name stays free, and what
// an import of an older version left behind does not hold it either.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { DiskLibrary, type WasmRepository } from "../src/mcp/library";
import { tempDir } from "./helpers";

const text = (s: string) => new TextEncoder().encode(s);

/** The calls an import makes; the file "bad" is no document. */
class FakeRepository {
  importFile(file: Uint8Array): string {
    if (new TextDecoder().decode(file) === "bad")
      throw new Error("not a document");
    return "h1";
  }
  flush() {
    return {
      packId: 0,
      packData: text("pack"),
      packIndex: text("idx"),
      refs: text('{"main":"h1"}'),
      evidence: new Uint8Array(),
    };
  }
  refs(): string {
    return '{"main":"h1"}';
  }
  free(): void {}
}

let tmp: ReturnType<typeof tempDir>;
let library: DiskLibrary;
beforeEach(() => {
  tmp = tempDir();
  library = new DiskLibrary(tmp.dir, {
    initSync: () => undefined,
    Repository: FakeRepository as unknown as new (
      owner: string,
    ) => WasmRepository,
  });
});
afterEach(() => tmp.done());

describe("a library on disk", () => {
  it("keeps a name free when its import fails", () => {
    expect(() => library.import("book", text("bad"), "book.idml")).toThrow(
      "not a document",
    );
    expect(library.list()).toEqual([]);
    expect(library.import("book", text("good"), "book.idml")).toBe("h1");
    expect(library.list().map((d) => d["name"])).toEqual(["book"]);
    expect(() => library.import("book", text("good"), "book.idml")).toThrow(
      "exists",
    );
  });

  it("takes the place of an import that did not finish", () => {
    const dir = join(tmp.dir, "repos", "book");
    mkdirSync(join(dir, "packs"), { recursive: true });
    writeFileSync(join(dir, "meta.json"), '{"name":"book"}');
    writeFileSync(join(dir, "packs", "7.idx"), "stale");
    expect(library.exists("book")).toBe(false);
    expect(library.list()).toEqual([]);
    library.import("book", text("good"), "book.idml");
    expect(library.exists("book")).toBe(true);
    expect(existsSync(join(dir, "packs", "7.idx"))).toBe(false);
  });
});
