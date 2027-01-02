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

// The zoom an application says in its status row.

import type { BundleHost } from "@paged-media/plugin-api";
import { useEffect, useState } from "react";

/** How often the camera is looked at: the viewport door has no camera event,
 *  and nobody sees a readout a quarter second behind a zoom. */
const POLL_MS = 250;

/** The zoom of the view `host` shows, in whole per cent. */
export function useZoomPercent(host: Pick<BundleHost, "viewport">): number {
  const read = () => Math.round(host.viewport.camera().scale * 100);
  const [percent, setPercent] = useState(read);
  useEffect(() => {
    const timer = setInterval(
      () => setPercent(Math.round(host.viewport.camera().scale * 100)),
      POLL_MS,
    );
    return () => clearInterval(timer);
  }, [host]);
  return percent;
}
