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

// Is a Paged project one web document? Read from the file, before anything
// is opened: as many frames as pages, nothing else on them, and one source.

import { unzip } from "@paged-media/helpers";

export async function isWebProject(bytes: Uint8Array): Promise<boolean> {
  let entries: Array<[string, Uint8Array]>;
  try {
    entries = await unzip(bytes);
  } catch {
    return false;
  }
  const text = new TextDecoder();
  const spreads = entries
    .filter(([path]) => /^Spreads\/.*\.xml$/.test(path))
    .map(([, xml]) => text.decode(xml))
    .join("\n");
  const count = (pattern: string) =>
    spreads.match(new RegExp(pattern, "g"))?.length ?? 0;
  const elements = (names: string) => count(`<(?:${names})[\\s/>]`);
  const pages = elements("Page");
  return (
    pages > 0 &&
    elements("Rectangle") === pages &&
    elements("Oval|Polygon|GraphicLine|TextFrame|Group") === 0 &&
    count(`Key="x-paged:media\\.paged\\.web"`) === 1
  );
}
