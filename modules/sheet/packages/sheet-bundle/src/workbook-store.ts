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

// Where the document's workbook is kept, behind the session: its container
// part (workbook-part.ts), which travels with the document, and one blob per
// browser, the cache of hosts without a container writer and the home of
// workbooks from before documents had parts (S-08).

import type { BundleHost } from "@paged-media/plugin-api";

import { boundFrames } from "./former";
import type { WorkbookBase } from "./object-bridge";
import { stampedItems } from "./page-reads";
import { writeWorkbookPart, type DatasetLink } from "./workbook-part";

/** S-08 persistence keys: the workbook bytes live in `host.blob` (binary),
 *  its display name in the KV `host.storage`. Per-plugin: the last persisted
 *  workbook is the one restored on reload. */
const BLOB_KEY = "workbook";
const BLOB_NAME_KEY = "workbook.name";
/** Whether a document holds the blob's workbook itself. */
const BLOB_PLACED_KEY = "workbook.inDocument";

/** What is stored beside the bytes (workbook-part.ts). */
export interface BesideWorkbook {
  chartSlots?: readonly number[] | null;
  link?: DatasetLink | null;
  base?: WorkbookBase | null;
  number?: number | null;
}

export interface WorkbookStore {
  /** Write the workbook to its two homes. Best effort: a persist failure
   *  never breaks an import. */
  write(bytes: Uint8Array, name: string, beside: BesideWorkbook): Promise<void>;
  /** The blob's workbook, for a document without a workbook part:
   *  `"always"` at boot, `"ifBound"` for a document that is opened. That one
   *  takes it only when it has a sheet frame and no document holds the
   *  workbook itself: the workbook of one document never reaches another. */
  cached(
    fallback: "always" | "ifBound",
  ): Promise<{ bytes: Uint8Array; name: string } | null>;
}

export function workbookStore(host: BundleHost): WorkbookStore {
  /** The flag at `BLOB_PLACED_KEY`, once written here. */
  let flag: boolean | null = null;
  return {
    async write(bytes, name, { chartSlots, link, base, number }) {
      let placed = true;
      try {
        await writeWorkbookPart(
          host,
          bytes,
          name,
          chartSlots,
          link,
          base,
          number,
        );
      } catch (err) {
        placed = false;
        host.log.warn("workbook container-part persist failed", err);
      }
      if (!host.supports("storage.blob@1")) return;
      try {
        await host.blob.write(BLOB_KEY, bytes);
        host.storage.set(BLOB_NAME_KEY, name);
        if (flag === placed) return;
        host.storage.set(
          BLOB_PLACED_KEY,
          placed && host.supports("storage.parts@1"),
        );
        flag = placed;
      } catch (err) {
        host.log.warn("workbook persist failed (kept in memory)", err);
      }
    },
    async cached(fallback) {
      if (!host.supports("storage.blob@1")) return null;
      const opened = fallback === "ifBound";
      if (opened && host.storage.get(BLOB_PLACED_KEY) === true) return null;
      let bytes: Uint8Array | null;
      try {
        bytes = await host.blob.read(BLOB_KEY);
      } catch (err) {
        host.log.warn("workbook restore read failed", err);
        return null;
      }
      if (
        !bytes ||
        (opened && boundFrames(await stampedItems(host)).length === 0)
      )
        return null;
      return {
        bytes,
        name: host.storage.get<string>(BLOB_NAME_KEY) ?? "workbook.xlsx",
      };
    },
  };
}
