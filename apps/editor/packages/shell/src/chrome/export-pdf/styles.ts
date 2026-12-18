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

// The Export PDF dialog's inline styles.

import type { CSSProperties } from "react";
import type { ReadinessCheck } from "../../lib/export-readiness";

export const sectionStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

export const kickerStyle: CSSProperties = {
  margin: 0,
  font: "700 10px var(--font-sans)",
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
};

export const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 12.5,
};

export const labelStyle: CSSProperties = {
  width: 120,
  flex: "none",
  color: "var(--pg-muted-fg)",
};

export const rowBodyStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "6px 12px",
  flex: 1,
  minWidth: 0,
};

export const segmentGroupStyle: CSSProperties = {
  display: "inline-flex",
  overflow: "hidden",
  borderRadius: 6,
  border: "1px solid var(--pg-border)",
};

/** A segment of the dialog's choices (the kit's `Segment`, which adds the
 *  pressed mark): the one that is on in the selected-reference pair, the
 *  others in primary text, both held to 7:1 in high contrast
 *  (theme-contrast.test.ts; Direct Layout 11.09). */
export function segmentStyle(active: boolean, divider: boolean): CSSProperties {
  return {
    height: 28,
    padding: "0 10px",
    border: "none",
    borderRight: divider ? "1px solid var(--pg-border)" : "none",
    fontFamily: "var(--font-sans)",
    fontSize: 12,
    cursor: "pointer",
    background: active ? "var(--pg-selected-ref)" : "transparent",
    color: active ? "var(--pg-selected-ref-fg)" : "var(--pg-text-primary)",
  };
}

export const checkStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 8,
  padding: "3px 0",
  fontSize: 12.5,
  lineHeight: 1.45,
};

export function dotStyle(level: ReadinessCheck["level"]): CSSProperties {
  return {
    width: 7,
    height: 7,
    borderRadius: "50%",
    flex: "none",
    transform: "translateY(-1px)",
    background:
      level === "blocker"
        ? "var(--status-error)"
        : level === "warning"
          ? "var(--status-review)"
          : "var(--status-approved)",
  };
}

export const linkStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  font: "inherit",
  fontWeight: 600,
  color: "var(--pg-primary)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

export const factsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "120px 1fr",
  gap: "4px 8px",
  margin: 0,
  fontSize: 12.5,
};

export const barTrackStyle: CSSProperties = {
  height: 6,
  borderRadius: 3,
  background: "var(--muted)",
  overflow: "hidden",
};

export const barFillStyle: CSSProperties = {
  height: "100%",
  background: "var(--pg-primary)",
  transition: "width var(--dur-fast)",
};
