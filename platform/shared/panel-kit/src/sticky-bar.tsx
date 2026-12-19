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

// A panel's header or commit bar: what must stay in sight while the sections
// under it scroll (Apply and its refusal, the open file and its Save). It
// sticks to the top of the panel, unless the panel is so short (one of
// several in a dock) that a stuck bar would cover the fields under it: there
// it scrolls with them.

import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
} from "react";

/** The nearest ancestor that scrolls `el` up and down. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

/** A bar that sticks to the top of its scroller while at least as much of the
 *  panel stays free under it. `style` gives it its ground and its spacing. */
export function StickyBar({
  style,
  ...props
}: ComponentPropsWithoutRef<"div">): React.JSX.Element {
  const bar = useRef<HTMLDivElement>(null);
  const [sticks, setSticks] = useState(true);
  useEffect(() => {
    const el = bar.current;
    const scroller = el && scrollerOf(el);
    if (!scroller || typeof ResizeObserver === "undefined") return;
    // Sticking does not change the bar's size, so this settles at once.
    const sizes = new ResizeObserver(() =>
      setSticks(el.offsetHeight * 2 <= scroller.clientHeight),
    );
    sizes.observe(el);
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, []);
  return (
    <div
      {...props}
      ref={bar}
      style={{
        ...style,
        position: sticks ? "sticky" : "static",
        top: 0,
        zIndex: 1,
      }}
    />
  );
}
