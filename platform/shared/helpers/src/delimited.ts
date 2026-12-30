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

// Delimited text (CSV, a spreadsheet's clipboard) as rows of fields, RFC
// 4180: a field in quotes holds separators and line ends, two quotes in it
// are one. The Rust reader is `paged_fmt::delimited`; both read the cases of
// test/delimited.json.

/** The rows of `text`, whose fields `separator` parts. A line with nothing
 *  on it is a row without fields. */
export function delimitedRows(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  const ends = () => text[at] === "\n" || text[at] === "\r";
  while (at < text.length) {
    const row: string[] = [];
    while (row.length > 0 || !ends()) {
      let field = "";
      if (text[at] === '"') {
        at++;
        for (;;) {
          const close = text.indexOf('"', at);
          field += text.slice(at, close < 0 ? undefined : close);
          at = close < 0 ? text.length : close + 1;
          if (text[at] !== '"') break;
          field += '"';
          at++;
        }
      }
      const start = at;
      while (at < text.length && text[at] !== separator && !ends()) at++;
      row.push(field + text.slice(start, at));
      if (text[at] !== separator) break;
      at++;
    }
    if (text.startsWith("\r\n", at)) at += 2;
    else if (ends()) at++;
    rows.push(row);
  }
  return rows;
}

/** The cells of a spreadsheet's clipboard text (tabs between cells, a line
 *  a row; a cell with a line end in it is in quotes, as Excel writes it). A
 *  line with nothing on it is a row of one empty cell. */
export function clipboardRows(text: string): string[][] {
  return delimitedRows(text, "\t").map((r) => (r.length > 0 ? r : [""]));
}

/** `rows` as a spreadsheet's clipboard text: what `clipboardRows` reads. */
export function clipboardText(rows: readonly (readonly string[])[]): string {
  const cell = (text: string) =>
    /^"|[\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  return rows.map((r) => r.map(cell).join("\t")).join("\n");
}
