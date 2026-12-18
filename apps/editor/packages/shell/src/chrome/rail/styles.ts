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

export const SLOT_SIZE = 28;
const SLOT_GAP = 2;
const RAIL_PAD_X = 5;
const RAIL_WIDTH = 2 * SLOT_SIZE + SLOT_GAP + 2 * RAIL_PAD_X;
/** The Direct Layout rail: one column, 54 px (the brief, §03). */
export const SINGLE_RAIL_WIDTH = 54;
/** A row of slots, for how many fit. */
export const SLOT_PITCH = SLOT_SIZE + SLOT_GAP;

export const railStyle: CSSProperties = {
  width: RAIL_WIDTH,
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  padding: `4px ${RAIL_PAD_X}px 6px`,
  boxSizing: "border-box",
  borderRight: "1px solid var(--chrome-border)",
  background: "var(--chrome-rail-bg)",
  overflow: "hidden",
};

/** The tools and All tools below them: the tools scroll, All tools stays. */
export const railToolbarStyle: CSSProperties = {
  flex: "1 1 auto",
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
  gridTemplateColumns: `repeat(2, ${SLOT_SIZE}px)`,
  gap: SLOT_GAP,
};

/** All tools: below the tools, never scrolled away (Direct Layout 07.07). */
export const allToolsStyle: CSSProperties = {
  flexShrink: 0,
  width: SLOT_SIZE,
  height: SLOT_SIZE,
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

export const footStyle: CSSProperties = {
  marginTop: "auto",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 4,
  paddingTop: 4,
};

/** A divider between clusters, with its margins. */
export const DIVIDER_HEIGHT = 9;

export const dividerStyle: CSSProperties = {
  width: SLOT_SIZE,
  height: 1,
  margin: "4px auto",
  background: "var(--chrome-divider)",
};

export const slotStyle: CSSProperties = {
  position: "relative",
  width: SLOT_SIZE,
  height: SLOT_SIZE,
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
  color: "var(--elevated)",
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

export const flyoutItemStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  height: 26,
  padding: "0 8px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--chrome-menu-text)",
  cursor: "pointer",
  textAlign: "left",
};

export const flyoutLabelStyle: CSSProperties = {
  flex: 1,
  fontSize: 12,
};

export const flyoutShortcutStyle: CSSProperties = {
  fontSize: 11,
  color: "var(--pg-muted-fg)",
};

export const tearOffStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  height: 22,
  padding: "0 8px",
  marginBottom: 2,
  border: "none",
  borderBottom: "1px solid var(--chrome-border)",
  borderRadius: 0,
  background: "transparent",
  color: "var(--chrome-label)",
  cursor: "pointer",
  fontSize: 11,
  textAlign: "left",
};

/** The family card (editor ADR 1255): its name and count, its
 *  sub-section headings, its note and Edit tools…. */
export const cardHeadStyle: CSSProperties = {
  padding: "4px 8px 6px",
  fontSize: 11,
  fontWeight: 600,
  color: "var(--chrome-label)",
};

export const cardSectionStyle: CSSProperties = {
  padding: "6px 8px 2px",
  fontSize: 10.5,
  color: "var(--chrome-label)",
  borderTop: "1px solid var(--chrome-border)",
  marginTop: 2,
};

export const cardHintStyle: CSSProperties = {
  maxWidth: 220,
  padding: "6px 8px 2px",
  fontSize: 11,
  lineHeight: 1.4,
  color: "var(--chrome-label)",
  borderTop: "1px solid var(--chrome-border)",
  marginTop: 2,
};

export const cardEditStyle: CSSProperties = {
  ...flyoutItemStyle,
  marginTop: 2,
  color: "var(--pg-link)",
  fontSize: 12,
};

export const paletteStyle: CSSProperties = {
  position: "fixed",
  zIndex: 60,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
};

export const paletteGripStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  height: 18,
  padding: "0 6px",
  borderBottom: "1px solid var(--chrome-border)",
  background: "var(--chrome-rail-bg)",
  borderTopLeftRadius: 6,
  borderTopRightRadius: 6,
  color: "var(--chrome-label)",
  fontSize: 11,
  touchAction: "none",
};

export const paletteCloseStyle: CSSProperties = {
  width: 14,
  height: 14,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "none",
  borderRadius: 3,
  background: "transparent",
  color: "var(--chrome-label)",
  cursor: "pointer",
  padding: 0,
  fontSize: 12,
  lineHeight: 1,
};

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
  fontSize: 10,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--chrome-label)",
};

export const tooltipHeadStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 10,
  justifyContent: "space-between",
};

export const tooltipTitleStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
};

export const tooltipKeyStyle: CSSProperties = {
  fontFamily: font.mono,
  fontSize: 11,
  padding: "0 4px",
  borderRadius: 3,
  border: "1px solid var(--chrome-divider)",
  color: "var(--chrome-label)",
};

export const tooltipBodyStyle: CSSProperties = {
  fontSize: 11.5,
  lineHeight: 1.4,
  opacity: 0.85,
};

export const tooltipMoreStyle: CSSProperties = {
  fontSize: 11,
  color: "var(--chrome-label)",
};
