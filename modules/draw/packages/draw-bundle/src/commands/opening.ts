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

// A migration of what an older Draw saved runs as part of opening the
// document, not as an edit (editor ADR 1203, amendment 3; draw ADR 367,
// amendment of 2026-12-21): the host keeps a document that read as its file
// reading so after it. A host without the door runs the writes plainly.

import type { BundleHost } from "@paged-media/plugin-api";

export function asPartOfOpening<T>(
  host: Pick<BundleHost, "document">,
  writes: () => Promise<T>,
): Promise<T> {
  return host.document.whileOpening
    ? host.document.whileOpening(writes)
    : writes();
}
