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

// What a paste finds on the clipboard.

import type { BundleHost } from "@paged-media/plugin-api";
import { clipboardRows } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { NOTICES } from "./messages";

export type Pasted =
  | { kind: "cells"; rows: string[][] }
  | { kind: "picture"; bytes: Uint8Array }
  | { kind: "none"; message: string };

/** Cells before a picture: a program that copies cells adds one of them. */
export async function readClipboard(host: BundleHost): Promise<Pasted> {
  try {
    const found = await host.clipboard.read();
    const rows = found?.tabular?.rows ?? clipboardRows(found?.text ?? "");
    if (rows.length > 0) return { kind: "cells", rows };
    if (found?.picture) return { kind: "picture", bytes: found.picture.bytes };
    return { kind: "none", message: t(NOTICES.nothingToPaste) };
  } catch (err) {
    host.log.warn("the clipboard could not be read", err);
    const message = err instanceof Error ? err.message : String(err);
    return { kind: "none", message };
  }
}
