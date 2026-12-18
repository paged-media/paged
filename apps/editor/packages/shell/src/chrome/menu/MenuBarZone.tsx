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

// The header's scroll zone around the menu bar (`data-menubar-scroll`),
// one for both headers: the bar measures whether the zone clips it
// (./more.ts), and under Menu the zone keeps the one trigger's width, so
// a crowded header gives its room to the others first, never the whole
// menu away.

import type { CSSProperties } from "react";

import { MenuBar } from "./MenuBar";
import { useMenuBarZoneStyle } from "./more";

const zoneStyle: CSSProperties = {
  minWidth: 0,
  overflowX: "auto",
  overflowY: "hidden",
  scrollbarWidth: "none",
};

export function MenuBarZone() {
  const style = useMenuBarZoneStyle(zoneStyle);
  return (
    <div data-menubar-scroll style={style}>
      <MenuBar />
    </div>
  );
}
