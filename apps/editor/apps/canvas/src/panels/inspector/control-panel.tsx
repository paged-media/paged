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

// Control (`paged.control`, study 22.05): Customize the toolbar. It was a
// horizontal strip of the Properties sections, which competed with the
// contextual bar; it is now the bar's own Customize (editor ADR 1252) in
// a panel: this context's controls on the bar, their order, pinning from
// search and Reset, the same rows the bar's Customize… shows. A pinned
// control is the bar's field: the same door, target, units, reference
// point and draft as the inspector's.

import { CustomizeBar } from "@paged-media/shell";

export function ControlPanel() {
  return (
    <div data-control-panel="ready">
      <CustomizeBar />
    </div>
  );
}
