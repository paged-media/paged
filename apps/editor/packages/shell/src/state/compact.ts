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

// Phones and tablets (editor ADR 294). The fill shapes (`template-fill`,
// `form`) change layout below a breakpoint measured on the EDITOR's root,
// not the window: an editor embedded in a narrow column of a wide page is
// narrow. A profile without a compact layout, the full and focused editors,
// has the desktop layout at every width.
//
// The size of a pointer target is one rule for all of them (amendment of
// 2026-12-19): touch-sized in a compact layout and wherever the primary
// pointer is coarse. `useTouchTargets` puts it on the editor's root as
// `data-touch`, which re-points `--target` (styles/theme.css), the smallest
// side of a control of the chrome; a component that computes its own size
// asks `useTouchSized`.

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";

import type { CompactLayout } from "../profile/types";
import { useChromeRegions } from "./chrome-regions";
import { useEditorRoot } from "./editor-root";

/** Below this width (CSS px, exclusive) a fill shape uses its compact
 *  layout. 720 keeps a tablet in portrait (768) on the desktop layout
 *  with touch-sized controls, and puts every phone on the compact one. */
export const COMPACT_MAX_WIDTH_PX = 720;

/** The smallest side of a touch target (WCAG 2.5.5, Apple's and
 *  Android's guidance): 44 CSS px. */
export const TOUCH_TARGET_PX = 44;

export function isCompactWidth(width: number): boolean {
  return width > 0 && width < COMPACT_MAX_WIDTH_PX;
}

/**
 * The customer's four width bands (the brief's chapter 05; ADR 294,
 * amendment of 2026-12-17), measured on the editor's root:
 *
 *   wide    ≥ 960   the proof beside a 320–360 px form
 *   medium  720–959 the active task first; proof and form side by side
 *                   only where the translated labels fit
 *   narrow  480–719 one surface at a time, with Show preview, the review
 *                   and a way back to the field
 *   phone   < 480   form first; the proof opens at fit
 *
 * `narrow` and `phone` are the compact layout (below
 * {@link COMPACT_MAX_WIDTH_PX}).
 */
export type WidthBand = "wide" | "medium" | "narrow" | "phone";

export const WIDTH_BAND_MIN_PX = {
  wide: 960,
  medium: COMPACT_MAX_WIDTH_PX,
  narrow: 480,
} as const;

export function widthBand(width: number): WidthBand {
  if (width >= WIDTH_BAND_MIN_PX.wide) return "wide";
  if (width >= WIDTH_BAND_MIN_PX.medium) return "medium";
  if (width >= WIDTH_BAND_MIN_PX.narrow) return "narrow";
  return "phone";
}

/** The editor's width band now. */
export function useWidthBand(): WidthBand {
  return widthBand(useEditorWidth());
}

function widthOf(root: HTMLElement | null): number {
  const measured = root ? root.getBoundingClientRect().width : 0;
  if (measured > 0) return measured;
  // Not laid out yet (or no layout at all, as in a DOM test): the window.
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

const WidthOverride = createContext<number | null>(null);

/** A part of the editor laid out at a width of its own (Direct Layout
 *  22.18): an author's preview of the template form at a customer's embed
 *  width. What reads the editor's width inside it, the width band and the
 *  compact layout, reads `px`. */
export function EditorWidthOverride({
  px,
  children,
}: {
  px: number;
  children: ReactNode;
}): ReactElement {
  return createElement(WidthOverride.Provider, { value: px }, children);
}

/** The editor root's width in CSS px, kept current. */
export function useEditorWidth(): number {
  const override = useContext(WidthOverride);
  const root = useEditorRoot();
  const [width, setWidth] = useState(() => widthOf(root));
  useEffect(() => {
    const update = () => setWidth(widthOf(root));
    update();
    window.addEventListener("resize", update);
    let observer: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update);
      observer.observe(root);
    }
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [root]);
  return override ?? width;
}

/** The profile's compact layout when the editor is narrow now; null for
 *  a desktop editor or a wide one. */
export function useCompactLayout(): CompactLayout | null {
  const { compact } = useChromeRegions();
  const width = useEditorWidth();
  return compact && isCompactWidth(width) ? compact : null;
}

const COARSE = "(pointer: coarse)";

function subscribeCoarse(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(COARSE);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

function coarseNow(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(COARSE).matches;
}

/** Whether the controls are touch-sized now: a compact layout, or a coarse
 *  primary pointer in any editor. */
export function useTouchSized(): boolean {
  const layout = useCompactLayout();
  const coarse = useSyncExternalStore(subscribeCoarse, coarseNow, () => false);
  return layout !== null || coarse;
}

/** Puts the rule on the editor's root, for the style sheets. */
export function useTouchTargets(): void {
  const root = useEditorRoot();
  const touch = useTouchSized();
  useLayoutEffect(() => {
    root?.toggleAttribute("data-touch", touch);
  }, [root, touch]);
}

/** The inline size of a touch target, or nothing when not touch-sized. */
export function touchTargetStyle(touch: boolean): CSSProperties {
  return touch ? { minHeight: TOUCH_TARGET_PX, minWidth: TOUCH_TARGET_PX } : {};
}
