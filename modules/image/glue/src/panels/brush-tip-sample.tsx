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

// A brush tip, drawn small: a sampled tip as its own alpha (black ink on
// clear), a computed tip as an ellipse whose edge softens with the
// hardness. The Brush Presets rows and their preview use it.

import { useEffect, useId, useState } from "react";
import { bytesToBase64, encodePng } from "@paged-media/helpers";

import type { BrushDynamics, TipBitmap } from "../brush-dynamics";

/** A tip bitmap as a PNG data URI (black ink, the tip's alpha). */
export async function tipBitmapUrl(bitmap: TipBitmap): Promise<string> {
  const { width, height, alpha } = bitmap;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data[i * 4 + 3] = alpha[i];
  const png = await encodePng({ width, height, data });
  return `data:image/png;base64,${bytesToBase64(png)}`;
}

/** A sampled tip: the PNG is made once per bitmap, after the first paint. */
function BitmapTip({ bitmap, size }: { bitmap: TipBitmap; size: number }) {
  const [made, setMade] = useState<{ of: TipBitmap; url: string } | null>(null);
  useEffect(() => {
    let live = true;
    void tipBitmapUrl(bitmap).then((url) => {
      if (live) setMade({ of: bitmap, url });
    });
    return () => {
      live = false;
    };
  }, [bitmap]);
  const url = made?.of === bitmap ? made.url : null;
  return url ? (
    <img
      alt=""
      src={url}
      width={size}
      height={size}
      style={{ objectFit: "contain", flex: "none" }}
      data-brush-tip-sample="sampled"
    />
  ) : (
    <span
      style={{
        width: size,
        height: size,
        flex: "none",
        display: "inline-block",
      }}
      data-brush-tip-sample="sampled"
    />
  );
}

/** A computed tip: an ellipse at the tip's angle and roundness, its edge
 *  as soft as the hardness says. */
function RoundTip({
  hardness,
  dynamics,
  size,
}: {
  hardness: number;
  dynamics: BrushDynamics;
  size: number;
}) {
  const id = useId();
  const r = size / 2 - 1;
  const tip = dynamics.tip;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
      aria-hidden
      style={{ flex: "none" }}
      data-brush-tip-sample="round"
    >
      <defs>
        <radialGradient id={id}>
          <stop
            offset={`${Math.round(Math.min(1, Math.max(0, hardness)) * 100)}%`}
            stopColor="currentColor"
          />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
        </radialGradient>
      </defs>
      <ellipse
        rx={r}
        ry={Math.max(0.5, r * tip.roundness)}
        transform={`rotate(${-tip.angle})`}
        fill={`url(#${id})`}
      />
    </svg>
  );
}

export function TipSample({
  hardness,
  dynamics,
  size = 24,
}: {
  hardness: number;
  dynamics: BrushDynamics;
  size?: number;
}) {
  return dynamics.bitmap ? (
    <BitmapTip bitmap={dynamics.bitmap} size={size} />
  ) : (
    <RoundTip hardness={hardness} dynamics={dynamics} size={size} />
  );
}
