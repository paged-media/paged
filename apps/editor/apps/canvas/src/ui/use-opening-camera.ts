/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The camera a document opens with in this editor: its first spread whole;
// on a phone, and where the text is the document, from its top.

import type { Camera } from "@paged-media/client";
import {
  textIsDocument,
  useCompactLayout,
  useEditorScope,
} from "@paged-media/shell";

import { openingCamera, type PageRect } from "./layout";

export function useOpeningCamera(rects: ReadonlyArray<PageRect>): {
  /** The opening camera of a viewport of this size. */
  opening: (width: number, height: number) => Camera;
  /** It starts at the top, so a resize before anything moved repeats it. */
  fromTop: boolean;
} {
  const phone = useCompactLayout() !== null;
  const text = textIsDocument(useEditorScope());
  return {
    opening: (width, height) =>
      openingCamera(width, height, rects, { phone, text }),
    fromTop: phone || text,
  };
}
