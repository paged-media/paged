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

import { useEffect } from "react";
import { PAGED_PALETTE_TOGGLE } from "../../state/commands/built-in-commands";
import { PAGED_FILE_EXPORT_PDF } from "../../state/commands/export-commands";
import { PAGED_FILE_OPEN_IDML } from "../../state/commands/file-commands";
import { useRegistries } from "../../state/registries-context";

/** Default menu items. Static — they reference always-on commands;
 *  per-panel entries are deferred to the command registry surface (the
 *  palette already shows them). */
export function useDefaultMenuItems(): void {
  const registries = useRegistries();
  useEffect(() => {
    const items = registries.menus;
    const handles = [
      items.register({
        path: "File/Open…",
        command: PAGED_FILE_OPEN_IDML,
        order: 10,
        group: "open",
      }),
      items.register({
        path: "File/Export PDF…",
        command: PAGED_FILE_EXPORT_PDF,
        order: 58,
        group: "produce",
        icon: "ui-export",
      }),
      // One menu home for the palette (the header's search field is the
      // other door). It sat in View as "Toggle command palette" beside
      // Edit's unrelated "Run command…"; Help ▸ Search is where a user
      // who cannot find something looks.
      items.register({
        path: "Help/Search commands…",
        command: PAGED_PALETTE_TOGGLE,
        order: 5,
        group: "search",
        icon: "ui-search",
      }),
    ];
    return () => {
      for (const h of handles) h.dispose();
    };
  }, [registries]);
}
