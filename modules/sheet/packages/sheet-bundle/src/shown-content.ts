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

// What a placed table shows, kept with the document.
//
// A table has no read door for its cells, so a refresh compares the workbook
// with the content last written there. A later session finds that in a
// container part named by the hash the frame's binding records,
// `placements/<hash>.json`: whichever version the document shows, after an
// undo too, the part its binding names is that content.

import type { BundleHost } from "@paged-media/plugin-api";
import { contentHash, type LoweredContent } from "../../sheet-host-model/src";

import type { DocumentMemory } from "./document-memory";

const partOf = (hash: string): string => `placements/${hash}.json`;

/** Keep `content`. Without it a later session puts a new table in the place
 *  of one the workbook has moved on from, instead of refreshing it. */
export async function rememberShownContent(
  host: BundleHost,
  content: LoweredContent,
): Promise<void> {
  try {
    await host.parts.write(
      partOf(contentHash(content)),
      new TextEncoder().encode(JSON.stringify(content)),
    );
  } catch (err) {
    host.log.warn("placement record write failed", err);
  }
}

/** The content kept under `hash`; null when there is none, or it is not what
 *  the hash says. What the tables of a workbook since replaced showed may not
 *  have a record yet. */
export async function recallShownContent(
  host: BundleHost,
  { keptRecords, leftContents }: DocumentMemory,
  hash: string,
): Promise<LoweredContent | null> {
  const left = leftContents.get(hash);
  if (left) return left;
  try {
    const bytes = await host.parts.read(partOf(hash));
    if (!bytes) return null;
    const content = JSON.parse(
      new TextDecoder().decode(bytes),
    ) as LoweredContent;
    if (contentHash(content) !== hash) return null;
    keptRecords.add(hash);
    return content;
  } catch (err) {
    host.log.warn("placement record read failed", err);
    return null;
  }
}

/** Drop the content kept under `hash`: no table shows it any more. */
export async function forgetShownContent(
  host: BundleHost,
  hash: string,
): Promise<void> {
  try {
    await host.parts.delete(partOf(hash));
  } catch (err) {
    host.log.warn("placement record delete failed", err);
  }
}

/** Write the records of what the placed tables show (`shown`, and what the
 *  tables of a workbook since replaced showed), and drop the ones this
 *  session wrote that no table shows any more. */
export async function keepShownContents(
  host: BundleHost,
  { keptRecords, ownRecords, leftContents }: DocumentMemory,
  shown: Map<string, LoweredContent>,
): Promise<void> {
  for (const [hash, content] of [...leftContents, ...shown]) {
    if (keptRecords.has(hash)) continue;
    await rememberShownContent(host, content);
    keptRecords.add(hash);
    ownRecords.add(hash);
  }
  for (const hash of [...ownRecords]) {
    if (shown.has(hash) || leftContents.has(hash)) continue;
    await forgetShownContent(host, hash);
    ownRecords.delete(hash);
    keptRecords.delete(hash);
  }
}
