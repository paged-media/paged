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

import { describe, expect, test } from "bun:test";

import { clipboardRows, clipboardText, delimitedRows } from "../src";
import cases from "./delimited.json" with { type: "json" };

describe("delimited text", () => {
  test("reads as the engine reads it, case by case", () => {
    for (const [text, separator, rows] of cases as [
      string,
      string,
      string[][],
    ][])
      expect(delimitedRows(text, separator), JSON.stringify(text)).toEqual(
        rows,
      );
  });

  test("a spreadsheet's cells come back as they were copied", () => {
    const rows = [
      ["Name", "Note"],
      ['say "hi"', "two\nlines"],
      ['"quoted"', "a\ttab"],
      [""],
      ["", "last"],
    ];
    const text = clipboardText(rows);
    expect(text).toBe(
      'Name\tNote\nsay "hi"\t"two\nlines"\n"""quoted"""\t"a\ttab"\n\n\tlast',
    );
    expect(clipboardRows(text)).toEqual(rows);
    expect(clipboardRows(`${text}\r\n`)).toEqual(rows);
  });
});
