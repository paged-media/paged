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

// A MINIATURE of one page item, drawn by the engine's own renderer
// (`host.render.element`, `render.snapshot@2`): the symbol rows' artwork
// thumbnails (Direct Layout 24.03) and a graphic style's appearance
// (24.02). The render is a read on its own door, outside a panel's
// reload, and is redone only when the item or its stamp (a revision) is
// new. A host without the door, or an item that draws nothing, shows the
// fallback words instead.

import type { BundleHost } from "@paged-media/plugin-api";
import { color, font } from "@paged-media/panel-kit";
import * as React from "react";

import { pngDataUri } from "../commands/rasterize";

/** The door the miniature needs. */
export const THUMB_FEATURE = "render.snapshot@2";

const boxStyle = (size: number): React.CSSProperties => ({
  width: size,
  height: size,
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: `1px solid ${color.border}`,
  borderRadius: 3,
  background: color.bg,
  overflow: "hidden",
  font: `var(--dock-text-2, 13px) ${font.sans}`,
  color: color.mutedFg,
  textAlign: "center",
});

export function ElementThumb(props: {
  host: BundleHost;
  /** The item: its kind and id (`{ kind: "instance", id }`), or null. */
  kind: string | null;
  id: string | null;
  /** Re-render when this changes (a symbol's revision, a style's). */
  stamp: string | number;
  /** What the miniature shows (its accessible name). */
  label: string;
  /** Shown when there is nothing to draw. */
  fallback: string;
  size?: number;
  attr?: readonly [string, string];
}): React.ReactElement {
  const { host, kind, id, stamp } = props;
  const size = props.size ?? 28;
  const key =
    kind !== null && id !== null && host.supports(THUMB_FEATURE)
      ? `${kind}:${id}:${stamp}`
      : null;
  const [drawn, setDrawn] = React.useState<{
    key: string;
    uri: string | null;
  } | null>(null);
  React.useEffect(() => {
    if (key === null || kind === null || id === null) return;
    let live = true;
    host.render.element({ kind, id } as never, { dpi: 36, marginPt: 4 }).then(
      (shot) => {
        if (live)
          setDrawn({
            key,
            uri: shot && shot.png.length > 0 ? pngDataUri(shot.png) : null,
          });
      },
      () => {
        if (live) setDrawn({ key, uri: null });
      },
    );
    return () => {
      live = false;
    };
  }, [host, key, kind, id]);
  const uri = drawn !== null && drawn.key === key ? drawn.uri : null;
  const attr = props.attr ? { [props.attr[0]]: props.attr[1] } : {};
  return (
    <span
      style={boxStyle(size)}
      role="img"
      aria-label={props.label}
      data-draw-thumb={uri ? "drawn" : "empty"}
      {...attr}
    >
      {uri ? (
        <img
          src={uri}
          alt=""
          style={{
            maxWidth: size - 4,
            maxHeight: size - 4,
            objectFit: "contain",
          }}
        />
      ) : (
        props.fallback
      )}
    </span>
  );
}
