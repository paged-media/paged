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

// Sheet 0 written from a data provider's records, for the session.

import type { BundleHost, ProviderRecordSet } from "@paged-media/plugin-api";

import type { SheetEngine } from "./engine";
import { cellToString } from "./session-helpers";

/** S-15 — seed sheet 0 of a fresh engine from a provider RecordSet: row 0
 *  = the schema field names (the header); rows 1.. = the column-major
 *  records (`columns[c][r-1]` → the cell at row r, col c). Every value
 *  goes in as a STRING via `cellToString` + `engine.setCell` — the engine
 *  re-types it in Rust (§3: no spreadsheet semantics in TS). Pure transport
 *  over the engine; tolerant of a per-cell write throwing (logs + skips).
 */
export function seedSheetFromRecords(
  host: Pick<BundleHost, "log">,
  engine: SheetEngine,
  records: ProviderRecordSet,
  clear?: { rows: number; cols: number },
): { rows: number; cols: number } {
  const fields = records.schema.fields;
  const extent = {
    rows: records.rowCount + 1,
    cols: Math.max(fields.length, records.columns.length),
  };
  // Header row (row 0) — the schema field names; body rows 1.. — column-
  // major: columns[c][r] is the cell value for data-row r, which lands
  // on sheet row r + 1.
  const inputs: { sheet: number; row: number; col: number; input: string }[] =
    [];
  for (let c = 0; c < fields.length; c++) {
    inputs.push({ sheet: 0, row: 0, col: c, input: fields[c].name });
  }
  for (let c = 0; c < records.columns.length; c++) {
    const col = records.columns[c];
    for (let r = 0; r < records.rowCount; r++) {
      inputs.push({
        sheet: 0,
        row: r + 1,
        col: c,
        input: cellToString(col[r]),
      });
    }
  }
  // A re-pull clears what the previous snapshot wrote beyond this one.
  if (clear) {
    for (let r = 0; r < clear.rows; r++) {
      for (let c = 0; c < clear.cols; c++) {
        if (r < extent.rows && c < extent.cols) continue;
        inputs.push({ sheet: 0, row: r, col: c, input: "" });
      }
    }
  }
  // ONE write + ONE recalc through the batch door when the engine has it;
  // per cell otherwise, or when the batch refuses an input (a bad cell is
  // then skipped alone).
  if (engine.setCells) {
    try {
      engine.setCells(inputs);
      return extent;
    } catch (err) {
      host.log.debug("sourceFromDataset: batch seed refused — per cell", err);
    }
  }
  for (const i of inputs) writeCell(host, engine, i.row, i.col, i.input);
  return extent;
}

/** Write one cell through the engine, tolerating a throw (an out-of-range
 *  or malformed input never aborts the whole seed — it logs + skips). */
function writeCell(
  host: Pick<BundleHost, "log">,
  engine: SheetEngine,
  row: number,
  col: number,
  value: string,
): void {
  try {
    engine.setCell(0, row, col, value);
  } catch (err) {
    host.log.warn(`sourceFromDataset: setCell(0,${row},${col}) failed`, err);
  }
}
