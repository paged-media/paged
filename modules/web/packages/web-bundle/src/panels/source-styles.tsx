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

// The Web source panel's look, shared by the panel and its tabs
// (source-header, source-inputs, source-check). Token-layer styling per the
// brand system: sentence case labels, UPPERCASE kicker labels with wide
// tracking, mono tabular code, hairline borders, no hardcoded hexes in
// chrome.

import type { CSSProperties, ReactElement, ReactNode } from "react";

import { About as KitAbout, font, radius, space } from "@paged-media/panel-kit";

import type { WebDiagnostic } from "../../../web-model/src";

export const kicker: CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: `${space[3]} 0 ${space[1]}`,
};

export const field: CSSProperties = {
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "2px 6px",
};

export const optionRow: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: `${space[1]} ${space[2]}`,
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  margin: `0 0 ${space[1]}`,
};

/** The summary of a collapsed group of the panel: the kicker look. */
export const disclosureKicker: CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
};

export const mutedNote: CSSProperties = {
  font: `10px ${font.sans}`,
  color: "var(--pg-muted-fg)",
};

/** A note under the fields of a wrapping `optionRow`: it takes a line of
 *  its own instead of squeezing beside the control. */
export const rowNote: CSSProperties = { ...mutedNote, flexBasis: "100%" };

/** The panel's primary button (the theme's primary fill). */
export const primaryButton: CSSProperties = {
  font: `500 12px ${font.sans}`,
  color: "var(--pg-primary-fg)",
  background: "var(--pg-primary)",
  border: "none",
  borderRadius: radius.md,
  padding: "6px 12px",
  cursor: "pointer",
};

/** A quiet bordered button (Revert, Add variable, ×). */
export const quietButton: CSSProperties = {
  font: `500 11px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "2px 8px",
  cursor: "pointer",
};

/** A collapsed "About" for detail a one-line note leaves out: the kit's,
 *  on a line of its own in a wrapping option row. */
export function About({ children }: { children: ReactNode }): ReactElement {
  return (
    <KitAbout attr="data-web-about" style={aboutLine}>
      {children}
    </KitAbout>
  );
}
const aboutLine: CSSProperties = {
  flexBasis: "100%",
  margin: `${space[1]} 0 0`,
};

export const DOT: Record<WebDiagnostic["severity"], string> = {
  error: "var(--status-error)",
  warning: "var(--status-review)",
  info: "var(--status-info)",
};
