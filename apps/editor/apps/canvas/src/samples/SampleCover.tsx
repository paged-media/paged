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

// A sample's cover (editor ADR 1243). The catalog lives on another origin
// (the module host, or a build's `VITE_SAMPLES_URL`), and the editor's
// resource policy admits pictures from its own origin, `blob:` and `data:`
// only: the cover is read through the network wall, as the catalog, the
// faces and the document are, and shown from a `blob:` URL that goes when
// the cover does. A catalog the wall admits has covers it admits; a cover
// that cannot be had keeps its box, marked missing.

import { useEffect, useState, type CSSProperties } from "react";
import { readThroughWall, type WallReadOptions } from "@paged-media/helpers";

/** A cover is a small picture; more than this is not one. */
const COVER_MAX_BYTES = 8 * 1024 * 1024;

export function SampleCover({
  src,
  style,
  fetch,
}: {
  /** The cover's URL, resolved against the catalog. */
  src: string;
  style?: CSSProperties;
  /** How the cover is fetched (tests inject one). */
  fetch?: WallReadOptions["fetch"];
}) {
  // The URL shown, for the `src` it was read for.
  const [cover, setCover] = useState<{
    src: string;
    url: string | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    let release = () => {};
    void readThroughWall(src, {
      maxBytes: COVER_MAX_BYTES,
      ...(fetch ? { fetch } : {}),
    }).then((got) => {
      const url =
        got.kind === "local" || got.kind === "fetched" ? got.url : null;
      if (!live) {
        if (got.kind === "fetched") got.release();
        return;
      }
      if (got.kind === "fetched") release = got.release;
      setCover({ src, url });
    });
    return () => {
      live = false;
      release();
    };
  }, [src, fetch]);
  const shown = cover?.src === src ? cover : null;
  if (shown?.url)
    return (
      <img src={shown.url} alt="" style={style} data-empty-sample-cover="" />
    );
  return (
    <span
      aria-hidden="true"
      style={{ ...style, background: "var(--pg-muted)" }}
      data-empty-sample-cover={shown ? "missing" : "loading"}
    />
  );
}
