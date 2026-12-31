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

import { loadIntoStore } from "./query/import";
import type { QueryHandle } from "./query/store";
import type { BinaryFormat } from "./persist";
import type { SessionDiagnostic } from "./session";
import { errText } from "./err-text";

/** An imported JSON / Parquet / XLSX file: the bytes the session saves. */
export interface ImportedFile {
  format: BinaryFormat;
  fileName: string;
  bytes: Uint8Array;
  sheet?: string;
  sheets?: string[];
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Load the data a document brought (`csv`, `files`: emptied) into the query
 *  store, except what `loaded` says is there as it is. False when some of it
 *  could not be loaded, which `report` then hears. */
export async function loadRestored(
  store: QueryHandle,
  csv: Map<string, string>,
  files: Map<string, ImportedFile>,
  report: (d: SessionDiagnostic) => void,
  loaded?: {
    csv: ReadonlyMap<string, string>;
    files: ReadonlyMap<string, ImportedFile>;
  },
): Promise<boolean> {
  let all = true;
  const load = async (what: string, run: () => unknown) => {
    try {
      await run();
    } catch (err) {
      all = false;
      report({
        level: "error",
        source: "restore",
        message: `${what} could not be loaded into the query engine: ${errText(err)}`,
      });
    }
  };
  for (const [name, text] of [...csv]) {
    csv.delete(name);
    if (loaded?.csv.get(name) === text) continue;
    await load(`the saved source "${name}"`, () => store.importCsv(name, text));
  }
  for (const [name, f] of [...files]) {
    files.delete(name);
    const was = loaded?.files.get(name);
    if (was && was.sheet === f.sheet && sameBytes(was.bytes, f.bytes)) continue;
    await load(`the saved file "${f.fileName}" (source "${name}")`, () =>
      loadIntoStore(store, name, f.format, f.bytes, f.sheet),
    );
  }
  return all;
}
