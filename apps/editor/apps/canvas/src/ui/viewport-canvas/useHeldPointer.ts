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

// What a held press hears besides its own pointer events (editor ADR 1260):
// Shift, Alt and the snapping bypass take effect when they are pressed or let
// go, not at the next move, and a drag at the edge of the viewport scrolls
// it, the drag going on from the place that comes under the pointer.

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { Camera } from "@paged-media/client";
import { listenForEditorKeys, useEditorScope } from "@paged-media/shell";

import { edgePull, sampleOf, type PointerSample } from "./pointer-sample";

/** The held press's last sample, and whether its drag scrolls the view. */
export function useHeldPointer(
  wrapperRef: React.RefObject<HTMLDivElement | null>,
) {
  const last = useRef<PointerSample | null>(null);
  // A press that began at the edge scrolls once it has been away from it.
  const armed = useRef(false);
  const [scrolling, setScrolling] = useState(false);

  /** How fast the view scrolls for a pointer at `at`. */
  const pullAt = (at: PointerSample) => {
    const box = wrapperRef.current?.getBoundingClientRect();
    return box ? edgePull(box, at.clientX, at.clientY) : null;
  };

  return {
    last,
    scrolling,
    pullAt,
    stopScrolling: () => setScrolling(false),
    /** A press began. */
    began(e: PointerSample) {
      last.current = sampleOf(e);
      armed.current = pullAt(e) === null;
    },
    /** It moved; `scrolls`: its drag scrolls the view at the edge. */
    moved(e: PointerSample, scrolls: boolean) {
      last.current = sampleOf(e);
      const pull = pullAt(e);
      if (!pull) armed.current = true;
      setScrolling(scrolls && pull !== null && armed.current);
    },
    /** Its modifiers changed where it stands: the sample they make. */
    modified(at: PointerSample, keys: Partial<PointerSample>): PointerSample {
      const next = { ...at, ...keys };
      last.current = next;
      return next;
    },
  };
}

/** Runs the held press's move when a modifier changes or the view scrolls
 *  under it, and scrolls the view while its drag is at the edge. */
export function useHeldEffects(
  pointer: ReturnType<typeof useHeldPointer>,
  host: {
    camera: Camera;
    onCameraChange: (camera: Camera) => void;
    /** Does a press hold the pointer? */
    held: () => boolean;
    scrolls: () => boolean;
    /** Run the held press's move for `sample`. */
    move: (sample: PointerSample) => void;
  },
): void {
  const { last, scrolling } = pointer;
  const scope = useEditorScope();

  const onModifier = useEffectEvent((e: KeyboardEvent) => {
    const at = last.current;
    if (!at || !host.held()) return;
    const { shiftKey, altKey, metaKey, ctrlKey } = e;
    if (
      at.shiftKey === shiftKey &&
      at.altKey === altKey &&
      at.metaKey === metaKey &&
      at.ctrlKey === ctrlKey
    )
      return;
    host.move(pointer.modified(at, { shiftKey, altKey, metaKey, ctrlKey }));
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => onModifier(e);
    const release = [
      listenForEditorKeys(scope, "keydown", on),
      listenForEditorKeys(scope, "keyup", on),
    ];
    return () => release.forEach((off) => off());
  }, [scope]);

  /** Scroll for `ms` milliseconds; stops once there is nothing to scroll. */
  const scroll = useEffectEvent((ms: number) => {
    const at = last.current;
    const pull =
      at && host.held() && host.scrolls() ? pointer.pullAt(at) : null;
    if (!pull) {
      pointer.stopScrolling();
      return;
    }
    const { camera } = host;
    host.onCameraChange({
      ...camera,
      tx: camera.tx - (pull[0] * ms) / 1000,
      ty: camera.ty - (pull[1] * ms) / 1000,
    });
  });
  useEffect(() => {
    if (!scrolling) return;
    let before = performance.now();
    let frame = 0;
    const step = (now: number) => {
      // A frame that came late does not jump.
      scroll(Math.min(Math.max(now - before, 0), 50));
      before = now;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [scrolling]);

  // The view has moved under the pointer: the drag goes on from there.
  const follow = useEffectEvent(() => {
    if (scrolling && last.current && host.held()) host.move(last.current);
  });
  useEffect(() => {
    follow();
  }, [host.camera]);
}
