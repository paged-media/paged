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

// The file dialogs' inline styles: a decision column of labelled rows
// (the brief's chapter 13).

import type { CSSProperties } from "react";

export const kickerStyle: CSSProperties = {
  margin: "4px 0 0",
  font: "600 var(--dock-text) var(--font-sans)",
};

export const factsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  gap: "4px 12px",
  margin: 0,
  fontSize: "var(--dock-text)",
};

export const termStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-muted-fg)",
};

export const defStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-primary, var(--pg-fg))",
  fontVariantNumeric: "tabular-nums",
};

export const noteStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

export const choiceStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  padding: "6px 8px",
  borderRadius: 4,
  border: "1px solid var(--pg-border)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

export const fieldStyle: CSSProperties = {
  height: 28,
  padding: "0 8px",
  borderRadius: 4,
  border: "1px solid var(--pg-field-outline, var(--pg-border))",
  background: "var(--pg-field, var(--pg-bg))",
  color: "inherit",
  font: "inherit",
  fontSize: "var(--dock-text)",
  minWidth: 0,
  flex: 1,
};

export const statusStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text)",
  color: "var(--pg-warning-fg, var(--status-review))",
};

export const columnStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

export const problemStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text)",
  color: "var(--status-error)",
};
