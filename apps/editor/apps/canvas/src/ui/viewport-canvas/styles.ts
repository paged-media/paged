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

// The inline styles of the viewport canvas's host, its canvas and the
// readout beside the pointer.

export const wrapperStyle: React.CSSProperties = {
  position: "relative",
  width: "100%",
  height: "100%",
  overflow: "hidden",
  background: "var(--canvas-surround)",
  touchAction: "none",
  overscrollBehavior: "none",
  userSelect: "none",
};

export const pointerReadoutStyle: React.CSSProperties = {
  position: "absolute",
  left: 0,
  top: 0,
  padding: "2px 6px",
  borderRadius: 3,
  background: "var(--elevated)",
  color: "var(--fg)",
  border: "1px solid var(--border)",
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-3, 12px)",
  whiteSpace: "pre",
  pointerEvents: "none",
};

export const canvasStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  display: "block",
};
