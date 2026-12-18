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

// A panel's home (extensions ADR 1116, Direct Layout C3; editor ADR 1256):
// a bundle names the role of the place its panel belongs, and the host
// maps the role to a group of its own arrangement (ADR 023/024: panel
// identity and placement are the host's). A home whose group the user has
// removed falls back to the first group of its side.

import type { PanelHome } from "@paged-media/plugin-api";

import type { DockSide } from "./composition";
import {
  addTab,
  dockOfGroup,
  dockWidth,
  locate,
  openTab,
  setDockWidth,
  type WorkspaceLayout,
} from "./layout-model";

/** Where each home is in the brief's composition (composition.ts). The
 *  shelf's drawers are fixed, so `output` opens in the right dock. */
export const HOME_GROUPS: Readonly<
  Record<PanelHome, { readonly side: DockSide; readonly group: string | null }>
> = {
  pages: { side: "left", group: "left.pages" },
  structure: { side: "left", group: "left.layers" },
  styles: { side: "right", group: "right.styles" },
  properties: { side: "right", group: "right.paragraph" },
  paint: { side: "right", group: "right.swatches" },
  output: { side: "right", group: null },
};

/** Open `panelId` where it belongs: shown where it is; else in the group
 *  it was closed from; else, as a temporary tab, in its home's group;
 *  else as `openTab` places it on its home's side (or `side`). */
export function openAtHome(
  ws: WorkspaceLayout,
  panelId: string,
  home: PanelHome | undefined,
  side: DockSide,
): WorkspaceLayout {
  const target = home ? HOME_GROUPS[home] : null;
  if (!target || locate(ws, panelId)) return openTab(ws, panelId, side);
  const last = ws.lastGroup[panelId];
  if (last !== undefined && dockOfGroup(ws, last) !== null)
    return openTab(ws, panelId, target.side);
  if (target.group !== null && dockOfGroup(ws, target.group) !== null)
    return addTab(ws, target.group, panelId, { temporary: true });
  return openTab(ws, panelId, target.side);
}

/** `ws` with the dock that shows `panelId` widened to `minWidth` (CSS px)
 *  when it is narrower; never narrowed. */
export function widenForPanel(
  ws: WorkspaceLayout,
  panelId: string,
  minWidth: number | undefined,
): WorkspaceLayout {
  if (minWidth === undefined || !(minWidth > 0)) return ws;
  const at = locate(ws, panelId);
  if (!at) return ws;
  const side = at.dock as DockSide;
  if (side !== "left" && side !== "right") return ws;
  return dockWidth(ws, side) >= minWidth
    ? ws
    : setDockWidth(ws, side, minWidth);
}
