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

// The tool rail's inline styles and slot geometry (chrome/rail/).

import type { CSSProperties } from "react";
import { font } from "@paged-media/panel-kit";
import { TOUCH_TARGET_PX } from "../../state/compact";

/** A slot's side: the chrome's pointer target, 28 px, or 44 px where the
 *  pointer is coarse (styles/theme.css, editor ADR 294). */
export const SLOT = "var(--target, 28px)";
const SLOT_GAP = 2;
const RAIL_PAD_X = 4;
/** The Direct Layout rail: one column, 54 px (the brief, §03), which also
 *  holds a 44 px slot. */
export const SINGLE_RAIL_WIDTH = 54;
/** A divider between clusters, with its margins. */
export const DIVIDER_HEIGHT = 9;
/** A row of slots, for how many fit. */
export const slotPitch = (touch: boolean): number =>
  (touch ? TOUCH_TARGET_PX : 28) + SLOT_GAP;

/** The rail's two rows, the tools and the foot. The tools get the height of
 *  all their slots (`wanted`) up to seven tenths of the rail, and never less
 *  than two rows (Selection and the tool in hand) and All tools; the foot
 *  has the rest, scrolling when that is too little for it, and never less
 *  than its first control and what ends it. Where not even that fits, the
 *  rail scrolls: nothing is out of reach in a short window. A rail without
 *  a foot is the tools alone. */
export const railRows = (
  pitch: number,
  wanted: number,
  { foot = true, end = false }: { foot?: boolean; end?: boolean } = {},
): string => {
  const rows = (foot ? 1 : 0) + (end ? 1 : 0);
  if (rows === 0) return "minmax(0, 1fr)";
  return `minmax(max(${3 * pitch + DIVIDER_HEIGHT}px, min(${wanted}px, 70%)), 1fr) minmax(${rows * (pitch + DIVIDER_HEIGHT) + 6}px, auto)`;
};

export const railStyle: CSSProperties = {
  width: `calc(2 * ${SLOT} + ${SLOT_GAP + 2 * RAIL_PAD_X + 2}px)`,
  flexShrink: 0,
  display: "grid",
  justifyItems: "center",
  padding: `4px ${RAIL_PAD_X}px 6px`,
  boxSizing: "border-box",
  borderRight: "1px solid var(--chrome-border)",
  background: "var(--chrome-rail-bg)",
  overflowX: "hidden",
  overflowY: "auto",
  scrollbarWidth: "none",
};

/** The tools and All tools below them: the tools scroll, All tools stays. */
export const railToolbarStyle: CSSProperties = {
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

export const railToolsStyle: CSSProperties = {
  flex: "1 1 auto",
  minHeight: 0,
  overflowY: "auto",
  overflowX: "hidden",
  scrollbarWidth: "none",
};

export const clusterStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: `repeat(2, ${SLOT})`,
  gap: SLOT_GAP,
};

/** All tools: below the tools, never scrolled away (Direct Layout 07.07). */
export const allToolsStyle: CSSProperties = {
  flexShrink: 0,
  width: SLOT,
  height: SLOT,
  marginTop: 2,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid transparent",
  borderRadius: 5,
  background: "transparent",
  color: "var(--chrome-icon)",
  cursor: "pointer",
  padding: 0,
};

/** One column of slots (the Direct Layout rail). */
export const singleClusterStyle: CSSProperties = {
  ...clusterStyle,
  gridTemplateColumns: SLOT,
};

export const footStyle: CSSProperties = {
  width: "100%",
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

export const footScrollStyle: CSSProperties = {
  flex: "1 1 auto",
  width: "100%",
  minHeight: 0,
  boxSizing: "border-box",
  overflowX: "hidden",
  overflowY: "auto",
  scrollbarWidth: "thin",
  display: "grid",
  alignContent: "start",
  justifyItems: "center",
  gap: 4,
  paddingTop: 4,
};

export const dividerStyle: CSSProperties = {
  width: SLOT,
  height: 1,
  margin: "4px auto",
  background: "var(--chrome-divider)",
};

export const slotStyle: CSSProperties = {
  position: "relative",
  width: SLOT,
  height: SLOT,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  // Non-shorthand border so the active style can override just the
  // colour without React's shorthand/longhand mixing warning.
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "transparent",
  borderRadius: 5,
  background: "transparent",
  color: "var(--chrome-icon)",
  cursor: "pointer",
  padding: 0,
};

/** Honest-stub presentation: dimmed, no pointer affordance. Mirrors
 *  the `ComingSoon` panel stub's muted treatment at rail scale. */
export const plannedStyle: CSSProperties = {
  opacity: 0.35,
  cursor: "default",
};

export const slotActiveStyle: CSSProperties = {
  background: "var(--chrome-slot-active)",
  color: "var(--chrome-icon-active)",
  borderColor: "var(--chrome-slot-active)",
};

export const flyoutMarkerStyle: CSSProperties = {
  position: "absolute",
  right: 2,
  bottom: 2,
  width: 0,
  height: 0,
  borderLeft: "4px solid transparent",
  borderBottom: "4px solid currentColor",
};

export const flyoutStyle: CSSProperties = {
  position: "fixed",
  zIndex: 50,
  display: "flex",
  flexDirection: "column",
  minWidth: 190,
  padding: 4,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
};

// The flyout's items (SlotFlyout.tsx) and a torn-off palette
// (FloatingPalette.tsx) keep their styles: they load on demand.

export const tooltipStyle: CSSProperties = {
  position: "fixed",
  zIndex: 70,
  transform: "translateY(-50%)",
  maxWidth: 240,
  padding: "7px 9px",
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
  color: "var(--chrome-menu-text)",
  pointerEvents: "none",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

export const tooltipClusterStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--chrome-label)",
};

export const tooltipHeadStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 10,
  justifyContent: "space-between",
};

export const tooltipTitleStyle: CSSProperties = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
};

export const tooltipKeyStyle: CSSProperties = {
  fontFamily: font.mono,
  fontSize: "var(--dock-text-2)",
  padding: "0 4px",
  borderRadius: 3,
  border: "1px solid var(--chrome-divider)",
  color: "var(--chrome-label)",
};

export const tooltipBodyStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  lineHeight: 1.4,
  opacity: 0.85,
};

export const tooltipMoreStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--chrome-label)",
};
