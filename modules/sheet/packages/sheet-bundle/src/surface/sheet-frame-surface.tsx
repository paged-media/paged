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

// The sheet's FRAME SURFACE (sheet ADR 510, extensions ADR 334): Excel
// inside the frame. While the frame is entered the grid is drawn on the
// main thread over it, with row and column headings inside the frame; a
// text field at the active cell is the cell editor (typing, the caret,
// input methods), a formula bar rides above the frame in screen space.
// Every state shown is the session's and every input goes through the
// session's grid operations, so the keyboard map, the undo journal and the
// page refresh are the ones the edit context always used.

import type { ComponentType } from "react";

import type { BundleHost, FrameSurfaceProps } from "@paged-media/plugin-api";

import { FullScreenSheet } from "./full-screen-sheet";
import { SheetFrameSurfaceView } from "./grid-surface";
import { SheetBarView } from "./sheet-bar";
import type { FrameSurfaceSession, SurfaceLink } from "./surface-link";

/** What the surface needs of the host. */
export interface FrameSurfaceHost {
  widgets: Pick<BundleHost["widgets"], "NumericField">;
  contribute: Pick<BundleHost["contribute"], "viewSurface">;
}

export interface SheetFrameSurface {
  render: ComponentType<FrameSurfaceProps>;
  bar: ComponentType<FrameSurfaceProps>;
}

export function makeSheetFrameSurface(
  session: FrameSurfaceSession,
  host: FrameSurfaceHost,
): SheetFrameSurface {
  const link: SurfaceLink = {
    session,
    NumericField: host.widgets.NumericField,
    viewSurface: host.contribute.viewSurface,
  };
  // Named bindings the React Compiler can see; the components they render
  // are declared at module level.
  const SheetFrameSurface = (props: FrameSurfaceProps) =>
    props.presentation === "fullscreen" ? (
      <FullScreenSheet {...props} link={link} />
    ) : (
      <SheetFrameSurfaceView {...props} link={link} />
    );
  const SheetBar = (props: FrameSurfaceProps) => (
    <SheetBarView {...props} link={link} />
  );
  return { render: SheetFrameSurface, bar: SheetBar };
}
