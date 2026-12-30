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

// Another document comes on screen while a flow is at work: the moment a
// multi-document spec is about, made to happen at a read of the flow's
// own, so it does not hang on how fast the engine answers.

import type { BundleHost } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

type Read =
  "meta" | "tree" | "pathAnchors" | "planarRegions" | "lookup" | "mutate";

/** The bundle's host kept on the document on screen now. */
export const keptHost = (h: HeadlessHost): BundleHost =>
  h.host.forDocument(h.host.document.activeId()!)!;

/** Put `id` on screen while the next `door` read of the document on screen
 *  is out: its answer arrives with the other document in front. */
export function showDuring(h: HeadlessHost, door: Read, id: string): void {
  // A flow may read through the bundle's host or the one kept on this
  // document; whichever comes first is held.
  const doors = [h.host.document, keptHost(h).document] as unknown as {
    [K in Read]: (...args: unknown[]) => Promise<unknown>;
  }[];
  const real = doors.map((d) => d[door]);
  doors.forEach((d, i) => {
    d[door] = async (...args) => {
      doors.forEach((other, j) => (other[door] = real[j]!));
      const answer = await real[i]!.apply(d, args);
      await h.documents.show(id);
      return answer;
    };
  });
}
