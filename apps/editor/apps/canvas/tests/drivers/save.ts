/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// THE SAVE DRIVER. The first save (File ▸ Save, .paged) of a document with
// no destination, new or imported, asks where its .paged goes: Save a
// working copy, or Save document for a new one (Direct Layout 13.11, editor
// ADR 1203; an imported file is never written). Under automation the browser can only hand out a download,
// so the dialog's answer is "Download copy", and later saves of the document
// download without asking. A document opened from the library saves there:
// no question, no download.
//
// `downloadPaged` runs a save (a command, a key, a menu row: `run`, not
// awaited before the question is answered, since the save waits for it),
// answers the question when it is asked, and returns the download.

import type { Download } from "@playwright/test";

import { answer, dialog } from "./dialogs";
import { scopeOf, type Target } from "./scope";

/** The dialog's title: a new document's, and an imported one's. */
export const WORKING_COPY = /^Save (document|a working copy)$/;

export async function downloadPaged(
  target: Target,
  run: () => Promise<unknown>,
  timeout?: number,
): Promise<Download> {
  const { page } = scopeOf(target);
  const download = page.waitForEvent("download", { timeout });
  const running = run();
  const asked = dialog(target, WORKING_COPY);
  const first = await Promise.race([
    download.then(() => "downloaded" as const),
    asked.waitFor({ state: "visible" }).then(
      () => "asked" as const,
      () => "downloaded" as const,
    ),
  ]);
  if (first === "asked") await answer(target, WORKING_COPY, "Download copy");
  const file = await download;
  await running;
  return file;
}
