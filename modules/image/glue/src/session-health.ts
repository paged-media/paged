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

// What is wrong with a document's stored layers, said in Problems when it
// opens (image ADR 491). Nothing in the file is changed for it: the frame
// keeps its picture, and what can be read stays.

import type { BundleHost, Diagnostic } from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import { committedFrames, parseRecord } from "./revision-history";
import { blobPath } from "./session-store";

const M = defineMessages("image.sessionHealth", {
  gone: "The layers of {count, plural, one {a picture} other {# pictures}} are missing from the file. The picture itself is still there and opens as one layer.",
  damaged:
    "The layers of {count, plural, one {a picture} other {# pictures}} cannot be read. The picture itself is still there and opens as one layer.",
});

const KEY = "stored-layers";

/** Check every committed picture of the document on screen. */
export async function checkSessions(host: BundleHost): Promise<void> {
  const here = hostHere(host);
  const frames = await committedFrames(here);
  const ids = { gone: [] as string[], damaged: [] as string[] };
  if (frames.length > 0) {
    const buffers = new Set(await here.parts.list("px/"));
    for (const { id, marker } of frames) {
      if (!marker.record) continue;
      const raw = await here.parts.read(marker.record);
      const record = parseRecord(raw);
      if (!raw) ids.gone.push(String(id.id));
      else if (!record) ids.damaged.push(String(id.id));
      else if (
        [record.manifest, ...record.buffers].some(
          (sha) => !buffers.has(blobPath(sha)),
        )
      )
        ids.gone.push(String(id.id));
    }
  }
  const found: Diagnostic[] = [];
  for (const kind of ["gone", "damaged"] as const)
    if (ids[kind].length > 0)
      found.push({
        severity: "warning",
        message: t(M[kind], { count: ids[kind].length }),
        source: ids[kind].join(", "),
      });
  host.diagnostics.set(KEY, found);
}

/** Check now, and whenever a document opens. */
export function contributeSessionHealth(host: BundleHost): {
  dispose(): void;
} {
  const check = () =>
    void checkSessions(host).catch((err: unknown) =>
      host.log.debug("image: the stored layers were not checked", err),
    );
  check();
  return host.document.onDidOpen(check);
}
