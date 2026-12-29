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

// The Links panel's two button styles, shared by the panel and the relink
// review. A module of their own, so the panel does not load the review
// (it loads on demand) to style its buttons.

import type { CSSProperties } from "react";

export const buttonStyle: CSSProperties = {
  font: "var(--dock-text) var(--font-sans)",
  height: 26,
  padding: "0 10px",
  borderRadius: 4,
  border: "1px solid var(--pg-border)",
  background: "transparent",
  color: "var(--pg-fg)",
  cursor: "pointer",
};

export const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid transparent",
  background: "var(--pg-primary)",
  color: "var(--pg-primary-fg)",
  fontWeight: 600,
};
