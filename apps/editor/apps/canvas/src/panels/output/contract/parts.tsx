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

// The Publication contract panel's parts (editor ADR 1236): a titled
// section, a labelled row, a text field that commits on Enter or blur, and
// the panel's styles.

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { color, font, radius } from "@paged-media/panel-kit";

export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section style={{ display: "grid", gap: 6, marginTop: 10 }}>
      <h3 style={kickerStyle}>{title}</h3>
      {children}
    </section>
  );
}

export function Row({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label style={rowStyle}>
      <span style={{ color: "var(--pg-muted-fg)" }}>{label}</span>
      {children}
    </label>
  );
}

/** A text field that commits on Enter or blur. */
export function TextField({
  data,
  value,
  onCommit,
}: {
  data: string;
  value: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      {...{ [data]: "" }}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
      style={inputStyle}
    />
  );
}

export const panelStyle: CSSProperties = {
  padding: 12,
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
};

export const mutedStyle: CSSProperties = {
  margin: "0 0 8px",
  color: "var(--pg-muted-fg)",
};

export const kickerStyle: CSSProperties = {
  margin: 0,
  fontSize: 10,
  fontWeight: 400,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
};

export const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(90px, 40%) 1fr",
  alignItems: "center",
  gap: 6,
};

export const buttonStyle: CSSProperties = {
  font: `11px ${font.sans}`,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  padding: "2px 8px",
};

export const linkStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  font: "inherit",
  color: "var(--pg-primary)",
  cursor: "pointer",
  flex: "none",
};

export const inputStyle: CSSProperties = {
  font: `12px ${font.sans}`,
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  padding: "2px 6px",
  minWidth: 0,
};
