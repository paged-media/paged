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

// A view of a host that replaces some of its doors stands for a host with
// ONE open document: a flow keeps itself on the document it was begun in
// (`hostHere`, src/open-document.ts), and the host the view's own
// `forDocument` answered would go round the doors the view replaced.

import type { BundleHost } from "@paged-media/plugin-api";

/** `view`, answering no other document: a flow stays on the view. */
export function oneDocument(view: BundleHost): BundleHost {
  return new Proxy(view, {
    get: (target, prop, receiver) =>
      prop === "forDocument"
        ? () => null
        : (Reflect.get(target, prop, receiver) as unknown),
  });
}
