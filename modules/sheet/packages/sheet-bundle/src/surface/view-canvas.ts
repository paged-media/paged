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

// The canvas a worksheet is drawn on: the engine has it, on the GPU or not
// at all (sheet ADR 546). Its size is the display's own pixels, so nothing is
// scaled between the engine's picture and the screen.

import { useEffect, useRef, useState, type RefObject } from "react";

import type { BundleHost, ViewSurface } from "@paged-media/plugin-api";

import type { DrawnCells } from "./view-cells";

/** The area's size in CSS pixels, and the canvas's in the display's. */
export interface CanvasSize {
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  /** Display pixels for each CSS pixel. */
  dpr: number;
}

/** `opening` until the engine has the canvas, then `ready`. `unsupported`:
 *  the browser gives no GPU; `engine`: the engine does not draw here;
 *  `lost`: the GPU went away and did not come back by itself. */
export type CanvasState =
  "opening" | "ready" | "unsupported" | "engine" | "lost";

export interface ViewCanvas {
  size: CanvasSize | null;
  state: CanvasState;
  /** What the browser said when the GPU went. */
  why: string | null;
  /** Show a frame of the whole canvas. */
  draw(frame: DrawnCells): void;
  /** The surfaces made so far: a new one starts empty. */
  surfaces: Surfaces;
  /** Ask for the GPU again. */
  retry(): void;
}

/** Counts the surfaces that were opened, each of which wants a frame. */
export interface Surfaces {
  count(): number;
  subscribe(listener: () => void): () => void;
}

function surfaceCount(): Surfaces & { made(): void } {
  let count = 0;
  const listeners = new Set<() => void>();
  return {
    count: () => count,
    made() {
      count += 1;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function sizeOf(el: HTMLElement, entry?: ResizeObserverEntry): CanvasSize {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = el.getBoundingClientRect();
  // The exact size where the browser says it: rounding CSS pixels is off by
  // one on a fractional display scale, and the picture would be resampled.
  const exact = entry?.devicePixelContentBoxSize?.[0];
  return {
    width,
    height,
    deviceWidth: Math.max(1, exact?.inlineSize ?? Math.round(width * dpr)),
    deviceHeight: Math.max(1, exact?.blockSize ?? Math.round(height * dpr)),
    dpr,
  };
}

function useSize(ref: RefObject<HTMLElement | null>): CanvasSize | null {
  const [size, setSize] = useState<CanvasSize | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const take = (next: CanvasSize) =>
      setSize((was) =>
        next.width < 1 || next.height < 1
          ? was
          : was && JSON.stringify(was) === JSON.stringify(next)
            ? was
            : next,
      );
    const observer = new ResizeObserver((entries) =>
      take(sizeOf(el, entries.at(-1))),
    );
    try {
      observer.observe(el, { box: "device-pixel-content-box" });
    } catch {
      observer.observe(el);
    }
    take(sizeOf(el));
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** A canvas of the engine's inside `ref`, as large as it. */
export function useViewCanvas(
  host: Pick<BundleHost, "contribute">,
  ref: RefObject<HTMLElement | null>,
  /** The bytes of a picture the frames name. */
  picture: (key: string) => Uint8Array | null,
): ViewCanvas {
  const size = useSize(ref);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CanvasState>("opening");
  const [why, setWhy] = useState<string | null>(null);
  const surface = useRef<ViewSurface | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const shown = useRef<CanvasSize | null>(null);
  const hadGpu = useRef(false);
  const measured = size !== null;
  const [surfaces] = useState(surfaceCount);

  // One canvas for each attempt: what was given to the engine once cannot be
  // given again. Later sizes go with the frames.
  useEffect(() => {
    const el = ref.current;
    if (!el || !measured) return;
    const at = sizeOf(el);
    const made = document.createElement("canvas");
    made.setAttribute("aria-hidden", "true");
    made.dataset.testid = "sheet-worksheet-canvas";
    Object.assign(made.style, {
      position: "absolute",
      left: "0",
      top: "0",
      display: "block",
    });
    made.width = at.deviceWidth;
    made.height = at.deviceHeight;
    el.prepend(made);
    canvas.current = made;
    let live = true;
    const opened = host.contribute.viewSurface(
      made.transferControlToOffscreen(),
      {
        width: at.deviceWidth,
        height: at.deviceHeight,
        onLost(reason) {
          if (!live) return;
          setWhy(reason);
          setState("lost");
        },
        picture,
      },
    );
    surface.current = opened;
    shown.current = at;
    surfaces.made();
    void opened.opened.then((how) => {
      if (!live) return;
      // A GPU that was there and is not given again is lost, not missing.
      if (how === "ready") hadGpu.current = true;
      setState(how === "unsupported" && hadGpu.current ? "lost" : how);
    });
    return () => {
      live = false;
      surface.current = null;
      canvas.current = null;
      opened.dispose();
      made.remove();
    };
  }, [host, ref, picture, measured, attempt, surfaces]);

  useEffect(() => {
    shown.current = size;
  }, [size]);

  const [doors] = useState(() => ({
    draw({ view, pxPerPt }: DrawnCells) {
      const at = shown.current;
      if (!at || !surface.current) return;
      // The canvas keeps its picture until the frame of the new size is
      // there; its box follows at once, so the cells stay under the pointer.
      if (canvas.current) {
        canvas.current.style.width = `${at.deviceWidth / at.dpr}px`;
        canvas.current.style.height = `${at.deviceHeight / at.dpr}px`;
      }
      void surface.current.draw({
        scene: view,
        width: at.deviceWidth,
        height: at.deviceHeight,
        // A zoom of 1 is 96 pixels an inch, four thirds of a point.
        zoom: pxPerPt * 0.75,
        dpr: at.dpr,
      });
    },
  }));

  return {
    size,
    state,
    why,
    draw: doors.draw,
    surfaces,
    retry() {
      setWhy(null);
      if (state !== "lost" || !surface.current) {
        setState("opening");
        setAttempt((n) => n + 1);
        return;
      }
      void surface.current.retry().then((ok) => {
        if (ok) setState("ready");
        // The engine's surface is over: start with another.
        else {
          setState("opening");
          setAttempt((n) => n + 1);
        }
      });
    },
  };
}
