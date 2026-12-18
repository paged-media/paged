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

// "Show in menu" opens the menus at a row; when the person clicked it with
// the pointer, the menus can appear under that pointer, which has not
// moved. The browser then tells the row the pointer is now over that the
// pointer entered it (and the one before that it left), and Radix moves
// the focus there, closing the way to the revealed row (Plugins ▸ PDF
// over Plugins ▸ Image ▸ … ▸ Warp…). `hold()` marks where the pointer is:
// until it moves from there, the pointer entering, leaving or moving over
// a menu is not a hover (the event's default is prevented, which Radix's
// handlers honour).

import { useEffect, useRef } from "react";

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface StillPointer {
  /** Hold the menus against the pointer until it moves. */
  hold(): void;
}

export function useStillPointer(): StillPointer {
  // Where the pointer last was, and where it was held.
  const lastRef = useRef<Point | null>(null);
  const heldRef = useRef<Point | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const still = (e: PointerEvent) => {
      const held = heldRef.current;
      return (
        held !== null &&
        Math.abs(e.clientX - held.x) < 0.5 &&
        Math.abs(e.clientY - held.y) < 0.5
      );
    };
    const inMenu = (node: EventTarget | null) =>
      node instanceof Element && node.closest('[role="menu"]') !== null;
    const onMove = (e: PointerEvent) => {
      if (still(e)) {
        if (inMenu(e.target)) e.preventDefault();
        return;
      }
      heldRef.current = null;
      lastRef.current = { x: e.clientX, y: e.clientY };
    };
    // The boundary events a menu drawn under the pointer gets (React's
    // enter and leave come from them).
    const onBoundary = (e: PointerEvent) => {
      if (still(e) && (inMenu(e.target) || inMenu(e.relatedTarget)))
        e.preventDefault();
    };
    const onDown = (e: PointerEvent) => {
      heldRef.current = null;
      lastRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerover", onBoundary, true);
    window.addEventListener("pointerout", onBoundary, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerover", onBoundary, true);
      window.removeEventListener("pointerout", onBoundary, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, []);
  return {
    hold() {
      heldRef.current = lastRef.current;
    },
  };
}
