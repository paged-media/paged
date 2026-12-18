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

// Two small pictures for the Blend options panel, because travel
// direction and paint order are different things that read alike in
// words. TRAVEL: the shapes along the spine with arrows from the first
// key to the second (reversed, they travel the other way, so geometry
// moves). PAINT ORDER: the same row of overlapping shapes, with the one
// on top drawn last (reversed, the last paints behind the first;
// nothing moves). Each step dot sits at its spine fraction, so the strip
// also shows the spacing and the easing.

import { color } from "@paged-media/panel-kit";

const W = 160;
const H = 28;

/** The travel strip: step dots at their spine fractions `us`, arrows in
 *  the direction of travel. */
export function BlendTravelStrip({
  us,
  reversed,
  label,
}: {
  us: readonly number[];
  reversed: boolean;
  label: string;
}) {
  const x = (u: number) => 10 + (W - 20) * u;
  const arrow = (u: number) => {
    const cx = x(u);
    const d = reversed ? -4 : 4;
    return `M${cx - d},${H / 2 - 4} L${cx + d},${H / 2} L${cx - d},${H / 2 + 4}`;
  };
  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      data-draw-blend-travel={reversed ? "reversed" : "forward"}
      data-draw-blend-strip-steps={us.length}
    >
      <line x1={x(0)} y1={H / 2} x2={x(1)} y2={H / 2} stroke={color.border} />
      <rect x={x(0) - 5} y={H / 2 - 5} width={10} height={10} fill={color.fg} />
      <circle cx={x(1)} cy={H / 2} r={5} fill={color.fg} />
      {us.map((u, i) => (
        <circle key={i} cx={x(u)} cy={H / 2} r={2.5} fill={color.primary} />
      ))}
      <path d={arrow(0.25)} fill="none" stroke={color.mutedFg} />
      <path d={arrow(0.75)} fill="none" stroke={color.mutedFg} />
    </svg>
  );
}

/** The paint-order picture: three overlapping squares, the top one last. */
export function BlendPaintOrder({
  reversed,
  label,
}: {
  reversed: boolean;
  label: string;
}) {
  const squares = [0, 1, 2].map((i) => ({ i, x: 20 + i * 18 }));
  const order = reversed ? [...squares].reverse() : squares;
  return (
    <svg
      width={W / 2}
      height={H}
      viewBox={`0 0 ${W / 2} ${H}`}
      role="img"
      aria-label={label}
      data-draw-blend-paint-order={reversed ? "reversed" : "forward"}
    >
      {order.map(({ i, x }) => (
        <rect
          key={i}
          x={x - 2}
          y={4}
          width={22}
          height={20}
          fill={i === 2 ? color.primary : color.fg}
          opacity={0.35 + i * 0.25}
          stroke={color.border}
        />
      ))}
    </svg>
  );
}
