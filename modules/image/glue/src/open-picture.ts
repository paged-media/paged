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

// A picture that arrives as a file of its own (File ▸ Open, a drop): the
// raster importer's work (activate.ts). It goes into the session, and the
// image's panel comes up for it. A file that is no picture raises nothing:
// the host hears a failure only as a throw, and says these words.

import type { BundleHost } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import type { ImageSession } from "./session";

const OPEN = defineMessages("image.open", {
  unreadable: "the file is damaged or is not a picture Paged can read",
});

export async function openPicture(
  host: BundleHost,
  session: ImageSession,
  panel: string,
  { name, bytes }: { name: string; bytes: Uint8Array },
): Promise<void> {
  if (!(await session.importBytes(name, bytes)))
    throw new Error(t(OPEN.unreadable), { cause: session.state().status });
  host.shell.openPanel(panel);
}
