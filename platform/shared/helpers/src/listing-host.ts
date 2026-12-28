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

import type { BundleHost } from "@paged-media/plugin-sdk/api";

/** The host a list publisher (plugin-sdk's `publishObjectList`) reads
 *  through when its rows show a value in words: `show` turns what an
 *  object holds at `path` ("smart", an id) into what a person reads. Only
 *  the list's text changes; the objects keep their values. */
export function listingHost(
  host: BundleHost,
  show: (path: string, value: unknown) => unknown,
): BundleHost {
  const objects = {
    query: (selector: string) => host.objects.query(selector),
    onDidChange: (listener: Parameters<typeof host.objects.onDidChange>[0]) =>
      host.objects.onDidChange(listener),
    get: async (address: string, path: string) => {
      const v = await host.objects.get(address, path);
      return v.kind === "value" ? { ...v, value: show(path, v.value) } : v;
    },
  };
  return {
    selection: host.selection,
    bindings: host.bindings,
    objects,
  } as unknown as BundleHost;
}
