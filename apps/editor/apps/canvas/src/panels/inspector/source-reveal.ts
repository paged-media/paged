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

// The editor's door to the definition a field's inherited value comes from
// (Direct Layout ch32 "Inherited": reveal the definition without applying
// it). A value from a paragraph, character or object style opens that
// style's options, pointed at it; nothing is applied, the selection stays.

import { setSourceReveal, type EditorScope } from "@paged-media/shell";

import {
  openStyleOptions,
  type StyleFamily,
} from "../styles/style-options-target";

const FAMILIES: Record<string, StyleFamily> = {
  paragraph: "paragraph",
  character: "character",
  object: "object",
};

/** Give `scope`'s fields their "Show {style}"; returns the removal. */
export function installSourceReveal(scope: EditorScope): () => void {
  return setSourceReveal(scope, (style) => {
    const family = FAMILIES[style.collection];
    if (!family) return false;
    openStyleOptions(scope, family, style.id);
    return true;
  });
}
