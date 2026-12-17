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

// The host's menu rows that raise a plugin's panels.

import { insertApplies } from "./guards";

/** A host menu entry for a PLUGIN's command (today: the Data panels).
 *
 *  Gated on the command being REGISTERED, not on a hardcoded list of
 *  bundles: a build without paged.data shows no Data entry rather than a
 *  dead one, which is the tool-rail rule ("worse than an empty slot")
 *  applied to the menu.
 */
export function pluginInsert(command: string) {
  return (state: unknown): boolean => {
    if (!insertApplies(state)) return false;
    const s = state as {
      registries?: { commands?: { list?: () => { id: string }[] } };
    } | null;
    const list = s?.registries?.commands?.list?.();
    return Array.isArray(list) && list.some((c) => c.id === command);
  };
}

/** The host's own entries that raise a PLUGIN's panels. Every in-tree
 *  bundle files its creation verbs through `contribute.menu()` itself (the
 *  host's courtesy `Object ▸ Insert …` entries for four of them, kept for a
 *  bundle on a host without the door, went in B3b), so what remains are
 *  the three `Data/…` rows: they raise PANELS through the registry-derived
 *  panel-show commands, which no plugin command supersedes. */
export const PLUGIN_INSERT_ENTRIES: {
  path: string;
  command: string;
  order: number;
  icon?: string;
}[] = [
  // The Data menu's host row shows the data workspace (editor ADR 1245),
  // the one panel the data panels folded into; paged.data files its own
  // rows for the steps (Data sources…, Data query…, Insert data binding…
  // and its verbs), so no row is filed twice.
  {
    path: "Data/Data workspace…",
    command: "paged.panel.show.media.paged.data.panel.workspace",
    order: 10,
  },
];
