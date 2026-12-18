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

// The insert layer's key bindings.

import type { KeybindingContribution } from "@paged-media/shell";
import { PAGED_INSERT_NEW_PAGE, PAGED_INSERT_PLACE_IMAGE } from "./ids";

/** Cmd+D — InDesign's Place. Both platform variants register, each a
 *  distinct key→command signature (INV-REG-3). Unguarded on purpose: a
 *  bundle binding the same chord under a `when` (paged.sheet's Fill down
 *  while a sheet frame is entered) wins while its guard holds — see
 *  `resolveBinding` — so Place is the chord's meaning everywhere else. */
export const INSERT_KEYBINDINGS: KeybindingContribution[] = [
  { key: "cmd+d", command: PAGED_INSERT_PLACE_IMAGE },
  { key: "ctrl+d", command: PAGED_INSERT_PLACE_IMAGE },
  // Direct Layout 15.01 — Insert page after the named page, the same
  // command as Layout ▸ Add page and the Pages module's footer.
  { key: "cmd+alt+p", command: PAGED_INSERT_NEW_PAGE },
  { key: "ctrl+alt+p", command: PAGED_INSERT_NEW_PAGE },
];
