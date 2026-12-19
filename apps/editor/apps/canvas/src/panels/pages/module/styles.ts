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

// The Pages module's styles: Direct Layout roles (`--pg-*`), panel-kit
// tokens, values in Plex Sans with tabular figures (`.pg-value`).

import type { CSSProperties } from "react";

import { color, font, radius } from "@paged-media/panel-kit";

const selectedRef = "var(--pg-selected-ref, #2149d8)";
const focus = "var(--pg-focus, #2149d8)";

export const root: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  height: "100%",
  minHeight: 0,
  font: `12px/1.4 ${font.sans}`,
  color: color.fg,
};

export const tabs: CSSProperties = {
  display: "flex",
  gap: 2,
  padding: "6px 8px 0",
  overflowX: "auto",
  flexShrink: 0,
};

export const tab = (selected: boolean): CSSProperties => ({
  font: `12px/1.4 ${font.sans}`,
  padding: "4px 8px",
  border: "none",
  borderBottom: `2px solid ${selected ? focus : "transparent"}`,
  background: "transparent",
  color: selected ? color.fg : color.mutedFg,
  cursor: "pointer",
  whiteSpace: "nowrap",
});

export const searchRow: CSSProperties = { padding: "6px 8px", flexShrink: 0 };

export const searchInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  height: 28,
  padding: "0 8px",
  font: `12px/1.4 ${font.sans}`,
  color: color.fg,
  background: "var(--pg-field, transparent)",
  border: `1px solid var(--pg-field-outline, ${color.border})`,
  borderRadius: radius.sm,
};

export const results: CSSProperties = {
  margin: "4px 0 0",
  padding: 0,
  listStyle: "none",
  maxHeight: 160,
  overflowY: "auto",
};

export const resultButton: CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "3px 6px",
  border: "none",
  background: "transparent",
  color: color.fg,
  font: `12px/1.4 ${font.sans}`,
  cursor: "pointer",
};

export const viewColumn: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
};

export const controlsRow: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "4px 10px",
  flexShrink: 0,
};

export const sliderLabel: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  color: color.mutedFg,
};

export const scroller: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "2px 8px 8px",
};

export const section: CSSProperties = { marginBottom: 6 };

export const sectionHeader: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  width: "100%",
  padding: "4px 2px",
  border: "none",
  background: "transparent",
  color: color.mutedFg,
  font: `600 11px/1.4 ${font.sans}`,
  letterSpacing: "0.02em",
  cursor: "pointer",
  textAlign: "left",
  whiteSpace: "pre",
};

export const spreadRow: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 2,
  padding: "6px 0",
};

export const spreadPages: CSSProperties = {
  display: "flex",
  gap: 0,
  alignItems: "flex-start",
};

export const tileWrap: CSSProperties = {
  position: "relative",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

export const tile = (
  w: number,
  h: number,
  picked: boolean,
  masterUse: boolean,
): CSSProperties => ({
  position: "relative",
  width: w,
  height: h,
  padding: 0,
  background: "var(--paper, #fff)",
  border: `1px solid ${color.border}`,
  boxShadow: picked
    ? `inset 0 0 0 2px ${selectedRef}`
    : masterUse
      ? "inset 0 0 0 2px var(--pg-warning-fg, #9a6a1c)"
      : "none",
  borderRadius: 1,
  cursor: "pointer",
  overflow: "hidden",
});

export const tileImage: CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "contain",
  display: "block",
};

export const masterBadge: CSSProperties = {
  position: "absolute",
  top: 2,
  left: 2,
  minWidth: 12,
  padding: "0 3px",
  font: `600 10px/14px ${font.sans}`,
  color: color.mutedFg,
  background: color.bg,
  borderRadius: 2,
};

export const tileFolio: CSSProperties = {
  font: `11px/1.4 var(--font-value, ${font.sans})`,
  fontVariantNumeric: "tabular-nums",
  color: color.mutedFg,
};

export const insertLine = (h: number): CSSProperties => ({
  position: "absolute",
  right: -3,
  top: 0,
  width: 2,
  height: h,
  background: focus,
  borderRadius: 1,
});

export const rangeLabel: CSSProperties = {
  border: "none",
  background: "transparent",
  color: color.fg,
  font: `11px/1.4 var(--font-value, ${font.sans})`,
  fontVariantNumeric: "tabular-nums",
  cursor: "pointer",
  padding: "0 4px",
};

export const footer: CSSProperties = {
  flexShrink: 0,
  borderTop: `1px solid ${color.border}`,
  padding: "6px 8px",
  display: "flex",
  flexDirection: "column",
  gap: 6,
};

export const summary: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
  cursor: "pointer",
};

export const optionsGrid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 8,
  paddingTop: 6,
};

export const fieldLabel: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  color: color.mutedFg,
};

export const numberInput: CSSProperties = {
  height: 26,
  padding: "0 6px",
  font: `12px/1.4 var(--font-value, ${font.sans})`,
  fontVariantNumeric: "tabular-nums",
  border: `1px solid var(--pg-field-outline, ${color.border})`,
  borderRadius: radius.sm,
  background: "var(--pg-field, transparent)",
  color: color.fg,
};

export const footerButtons: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
};

export const secondaryButton: CSSProperties = {
  padding: "4px 10px",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  color: color.fg,
  font: `12px/1.4 ${font.sans}`,
  cursor: "pointer",
};

export const primaryButton: CSSProperties = {
  ...secondaryButton,
  border: "none",
  background: color.primary,
  color: color.primaryFg,
};

export const iconButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  padding: 0,
  border: "none",
  background: "transparent",
  color: color.fg,
  borderRadius: radius.sm,
  cursor: "pointer",
};

export const row = (current: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "2px 4px",
  borderRadius: radius.sm,
  background: current
    ? "var(--pg-selected-ref-wash, rgba(33,73,216,0.08))"
    : "transparent",
});

export const rowTitle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  textAlign: "left",
  border: "none",
  background: "transparent",
  color: color.fg,
  font: `12px/1.4 ${font.sans}`,
  padding: "2px 0",
  cursor: "pointer",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const rowTrail: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  color: color.mutedFg,
  font: `11px/1.4 ${font.sans}`,
};

export const heading: CSSProperties = {
  margin: "8px 0 4px",
  color: color.mutedFg,
  font: `600 11px/1.4 ${font.sans}`,
};

export const note: CSSProperties = {
  margin: "4px 0",
  color: color.mutedFg,
};

export const empty: CSSProperties = { padding: 12, color: color.mutedFg };

/** The anchor a button's tooltip hangs from (Duplicate spread, 11.12). */
export const tipAnchor: CSSProperties = {
  position: "relative",
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "flex-end",
};

/** A tooltip under its button: a head and the description. A steady hit
 *  area: it floats, so the row does not move as it shows. */
export const tip: CSSProperties = {
  position: "absolute",
  top: "100%",
  right: 0,
  zIndex: 2,
  width: 220,
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "6px 8px",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  color: color.fg,
  font: `400 11px/1.4 ${font.sans}`,
  pointerEvents: "none",
};

export const tipHead: CSSProperties = { fontWeight: 600 };
