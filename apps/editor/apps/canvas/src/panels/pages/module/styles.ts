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

import { color } from "@paged-media/panel-kit";

const selectedRef = "var(--pg-selected-ref, #2149d8)";
const focus = "var(--pg-focus, #2149d8)";

export const root: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  height: "100%",
  minHeight: 0,
  color: color.fg,
};

/** The header row's start: the section's name, cut before the switch. */
export const headerStart: CSSProperties = {
  display: "flex",
  flex: 1,
  alignItems: "center",
  minWidth: 0,
};

/** The section's name with its chevron at the panel's inset. */
export const sectionToggle: CSSProperties = {
  maxWidth: "100%",
  marginInlineStart: -6,
  fontWeight: 500,
};

export const sectionOrder: CSSProperties = {
  marginInlineEnd: 8,
  fontWeight: 600,
};

export const sectionWords: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const sectionName: CSSProperties = { minWidth: 0 };

/** A later section's heading, in the list: between hairline and rows. */
export const laterSection: CSSProperties = {
  display: "flex",
  minWidth: 0,
  padding: "8px 0 2px",
};

export const viewSwitch: CSSProperties = {
  display: "flex",
  flexShrink: 0,
  marginInlineEnd: -2,
};

export const searchRow: CSSProperties = {
  flexShrink: 0,
  padding: "0 var(--density-pad, 12px) 8px",
};

export const sizeRow: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flexShrink: 0,
  gap: 2,
  padding: "0 var(--density-pad, 12px) 8px",
};

export const results: CSSProperties = {
  margin: "4px 0 0",
  padding: 0,
  listStyle: "none",
  maxHeight: 160,
  overflowY: "auto",
};

export const resultButton: CSSProperties = {
  width: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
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
  gap: 6,
  paddingBottom: 8,
};

export const scroller: CSSProperties = {
  position: "relative",
  padding: "8px var(--density-pad, 12px) 12px",
};

/** The spreads of a section, `columns` beside each other. */
export const spreadGrid = (columns: number, short: boolean): CSSProperties => ({
  display: "grid",
  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
  gap: short ? "2px 12px" : "20px 12px",
  alignItems: "start",
});

/** A spread in the grid: its miniature over its folios. */
export const spreadCell: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 4,
  minWidth: 0,
};

/** A spread that has a row of its own: its words beside its miniature. */
export const spreadRow = (short: boolean): CSSProperties => ({
  display: "flex",
  gridColumn: "1 / -1",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
  margin: "0 -6px",
  padding: short ? "8px 6px" : "14px 6px",
});

export const tileWrap: CSSProperties = {
  position: "relative",
  display: "inline-flex",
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

export const tileFolio: CSSProperties = {
  fontSize: "var(--dock-text-2, 13px)",
  fontVariantNumeric: "tabular-nums",
  color: color.mutedFg,
};

/** Where Insert after puts its pages: after the named page. */
export const insertLine: CSSProperties = {
  position: "absolute",
  insetInlineEnd: -2,
  insetBlock: -2,
  zIndex: 1,
  width: 3,
  background: focus,
  borderRadius: 1,
  pointerEvents: "none",
};

export const footerHolder: CSSProperties = {
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
};

export const insertForm: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "10px var(--density-pad, 12px) 12px",
  borderTop: "1px solid var(--pg-group-perimeter)",
};

export const footer: CSSProperties = {
  flexShrink: 0,
  borderTop: "1px solid var(--pg-group-perimeter)",
  background: "var(--pg-panel-header)",
  padding: "8px var(--density-pad, 12px)",
  display: "flex",
  flexDirection: "column",
  gap: 6,
};

export const optionsGrid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: "var(--density-pair-gap, 10px)",
};

export const fieldLabel: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  minWidth: 0,
  color: "var(--pg-text-secondary)",
};

export const numberInput: CSSProperties = {
  height: "var(--density-control-h, 32px)",
  padding: "0 8px",
  font: "inherit",
  fontVariantNumeric: "tabular-nums",
  border: `1px solid var(--pg-field-outline, ${color.border})`,
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field, transparent)",
  color: color.fg,
};

export const footerButtons: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 6,
};

export const secondaryButton: CSSProperties = {
  minHeight: "var(--target, 28px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "transparent",
  color: color.fg,
  font: "inherit",
  cursor: "pointer",
};

export const primaryButton: CSSProperties = {
  ...secondaryButton,
  borderColor: "transparent",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
};

export const iconButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "var(--target, 28px)",
  height: "var(--target, 28px)",
  padding: 0,
  border: "none",
  background: "transparent",
  color: "var(--pg-text-secondary)",
  borderRadius: "var(--density-field-radius, 4px)",
  cursor: "pointer",
};

export const row = (current: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 6,
  minHeight: "var(--density-control-h, 32px)",
  margin: "0 -6px",
  padding: "0 6px",
  borderRadius: "var(--density-field-radius, 4px)",
  background: current ? "var(--pg-selected-ref)" : "transparent",
});

export const rowTitle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  minHeight: "var(--target, 28px)",
  textAlign: "start",
  border: "none",
  background: "transparent",
  color: color.fg,
  font: "inherit",
  padding: 0,
  cursor: "pointer",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export const rowTrail: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2, 13px)",
};

export const heading: CSSProperties = {
  margin: "10px 0 4px",
  color: color.fg,
  fontSize: "var(--dock-text, 14px)",
  fontWeight: 600,
};

export const note: CSSProperties = {
  margin: "4px 0",
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2, 13px)",
};

export const empty: CSSProperties = {
  padding: "var(--density-pad, 12px)",
  color: "var(--pg-text-secondary)",
};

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
  insetInlineEnd: 0,
  zIndex: 2,
  width: 210,
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "8px 10px",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--elevated, var(--pg-panel))",
  boxShadow: "var(--shadow-floating)",
  color: color.fg,
  fontSize: "var(--dock-text-2, 13px)",
  fontWeight: 400,
  textAlign: "start",
  pointerEvents: "none",
};

/** The same tooltip over a button at the panel's foot, its end at the
 *  panel's inset. */
export const tipAbove: CSSProperties = {
  top: "auto",
  bottom: "calc(100% + 6px)",
  insetInlineEnd: -28,
};

export const tipHead: CSSProperties = { fontWeight: 600 };

/** A folio or a range of them. */
export const folio: CSSProperties = { fontVariantNumeric: "tabular-nums" };
