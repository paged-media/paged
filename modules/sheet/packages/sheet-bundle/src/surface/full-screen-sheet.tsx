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

// A sheet on the whole screen: its tabs, the status bar and its own zoom.

import { useRef } from "react";

import type { FrameSurfaceProps } from "@paged-media/plugin-api";

import { SheetFrameSurfaceView } from "./grid-surface";
import { SheetFooter } from "./sheet-footer";
import { sheetZoom, useWheelZoom, useZoom, type SheetZoom } from "./sheet-zoom";
import { editors, type SurfaceLink } from "./surface-link";

/** The strip under the grid in full screen (sheet tabs, status, zoom). */
export const FOOTER_PT = 26;
/** Each surface's full-screen zoom, kept while the frame is re-entered. */
const zooms = new WeakMap<SurfaceLink, SheetZoom>();

function zoomOf(link: SurfaceLink): SheetZoom {
  const zoom = zooms.get(link) ?? sheetZoom();
  zooms.set(link, zoom);
  return zoom;
}

/** The surface's props at a zoom: the grid sees a smaller (or larger)
 *  area at a larger (or smaller) scale, and pointer points in it. */
export function zoomedProps(
  props: FrameSurfaceProps,
  zoom: number,
  footerPt: number,
): FrameSurfaceProps {
  return {
    ...props,
    widthPt: props.widthPt / zoom,
    heightPt: Math.max(1, props.heightPt - footerPt) / zoom,
    pxPerPt: props.pxPerPt * zoom,
    toContentPt: (x, y) => {
      const p = props.toContentPt(x, y);
      return p ? [p[0] / zoom, p[1] / zoom] : null;
    },
  };
}

export function FullScreenSheet({
  link,
  ...props
}: FrameSurfaceProps & { link: SurfaceLink }) {
  const session = link.session;
  const zoom = zoomOf(link);
  const at = useZoom(zoom);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useWheelZoom(wrapRef, zoom);
  const inner = zoomedProps(props, at, FOOTER_PT);
  return (
    <div
      ref={wrapRef}
      data-testid="sheet-fullscreen"
      style={{ position: "relative", width: "100%", height: "100%" }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: inner.widthPt,
          height: inner.heightPt,
          transform: `scale(${at})`,
          transformOrigin: "0 0",
        }}
      >
        <SheetFrameSurfaceView {...inner} link={link} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        <SheetFooter
          session={session}
          zoom={zoom}
          show={(id) => void session.setFrameSheet(id)}
          focusGrid={() => editors.get(link)?.focus({ preventScroll: true })}
          height={FOOTER_PT}
        />
      </div>
    </div>
  );
}
