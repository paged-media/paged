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

// Whether a web frame is locked, as the source panel reads it: a locked
// frame's source shows read-only (Direct Layout 11.29).

import { useEffect, useState } from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

/** Whether the frame is locked (Object ▸ Lock): its source then shows
 *  read-only, still selectable and its problems still reachable. Re-read
 *  after every document change (a lock, an unlock, an undo of either). */
export function useFrameLocked(host: BundleHost, id: ElementId): boolean {
  const [locked, setLocked] = useState(false);
  const { kind, id: frameId } = id as { kind?: unknown; id?: unknown };
  const address = `${String(kind)}:${String(frameId)}`;
  useEffect(() => {
    let stale = false;
    const read = (): void => {
      // A host without the object door reads as unlocked.
      void Promise.resolve()
        .then(() => host.objects.get(address, "elementLocked"))
        .then(
          (v) => {
            if (!stale) setLocked(v.kind === "value" && v.value === true);
          },
          () => {},
        );
    };
    read();
    const sub = host.document.onDidChange(read);
    return () => {
      stale = true;
      sub.dispose();
    };
  }, [host, address]);
  return locked;
}
