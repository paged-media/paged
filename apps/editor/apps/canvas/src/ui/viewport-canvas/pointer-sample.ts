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

// A pointer sample the canvas can run again: when a modifier changes, or the
// view scrolls, under a pointer that stays where it is.

/** What the canvas reads of a pointer event. */
export type PointerSample = Pick<
  React.PointerEvent<HTMLDivElement>,
  | "currentTarget"
  | "target"
  | "clientX"
  | "clientY"
  | "shiftKey"
  | "altKey"
  | "metaKey"
  | "ctrlKey"
  | "pointerId"
  | "pointerType"
  | "button"
  | "buttons"
  | "pressure"
  | "tiltX"
  | "tiltY"
  | "timeStamp"
>;

/** A copy that outlives the event (`currentTarget` does not). */
export const sampleOf = (e: PointerSample): PointerSample => ({
  currentTarget: e.currentTarget,
  target: e.target,
  clientX: e.clientX,
  clientY: e.clientY,
  shiftKey: e.shiftKey,
  altKey: e.altKey,
  metaKey: e.metaKey,
  ctrlKey: e.ctrlKey,
  pointerId: e.pointerId,
  pointerType: e.pointerType,
  button: e.button,
  buttons: e.buttons,
  pressure: e.pressure,
  tiltX: e.tiltX,
  tiltY: e.tiltY,
  timeStamp: e.timeStamp,
});

/** How near the edge of the viewport a drag scrolls it, px, and how fast it
 *  does right at the edge, px a second (twice that beyond it). */
const EDGE_PX = 20;
const EDGE_SPEED = 600;

/** How fast a drag at `(x, y)` scrolls the viewport `box`, px a second on
 *  each axis; null away from its edges. */
export function edgePull(
  box: { left: number; top: number; right: number; bottom: number },
  x: number,
  y: number,
): [number, number] | null {
  const axis = (at: number, from: number, to: number) => {
    // A viewport hardly larger than its two edges has no middle to drag in.
    if (to - from < EDGE_PX * 4) return 0;
    const low = (from + EDGE_PX - at) / EDGE_PX;
    const high = (at - (to - EDGE_PX)) / EDGE_PX;
    const depth = low > 0 ? -low : Math.max(high, 0);
    return Math.max(-2, Math.min(2, depth)) * EDGE_SPEED;
  };
  const pull: [number, number] = [
    axis(x, box.left, box.right),
    axis(y, box.top, box.bottom),
  ];
  return pull[0] === 0 && pull[1] === 0 ? null : pull;
}
