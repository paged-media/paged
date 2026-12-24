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

// What an import or an export of this bundle could not carry, said in one
// place: the log, and the host's compatibility report (editor ADR 1222),
// which reads the direction and the format from the key.

import type { BundleHost, LossEntry } from "@paged-media/plugin-api";
import { lossDiagnostics } from "@paged-media/plugin-sdk";

/** Say `losses` of the importer or exporter `source` for file `name`. An
 *  operation that lost nothing takes its last report back. */
export function reportLosses(
  host: BundleHost,
  source: string,
  name: string,
  losses: readonly LossEntry[],
): void {
  for (const l of losses)
    host.log.warn(`${source}: ${name}: ${l.message ?? l.code} (${l.count}×)`);
  const m = /\.(import|export)er\.(\w+)$/.exec(source);
  if (m)
    host.diagnostics.set(
      `${m[1]}/${m[2]}`,
      lossDiagnostics(losses, { source: name }),
    );
}
