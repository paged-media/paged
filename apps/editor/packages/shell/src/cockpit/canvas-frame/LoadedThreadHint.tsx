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

// The loaded thread says what the next press does (Direct Layout R02).
// While a story's out-port is loaded, the hint over the canvas names the
// two answers, a frame to link or one to draw, and the way out. It is a
// status, never a target: the pointer passes through it to the canvas
// under it, and it leaves when the thread is placed or cancelled.

import type { CSSProperties } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useOptionalThreading } from "../../state/threading-context";

export const LOADED_THREAD = defineMessages("shell.loadedThread", {
  hint: "Click a frame or draw one · Esc to cancel",
});

export function LoadedThreadHint() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  if (!threading) return null;
  // The live region stays in the DOM, so what is added to it is announced.
  return (
    <div role="status" data-loaded-thread-status="" style={regionStyle}>
      {threading.loaded && (
        <span data-loaded-thread-hint="" style={hintStyle}>
          {strings.t(LOADED_THREAD.hint)}
        </span>
      )}
    </div>
  );
}

const regionStyle: CSSProperties = {
  position: "absolute",
  bottom: 12,
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 5,
  maxWidth: "calc(100% - 32px)",
  pointerEvents: "none",
};

const hintStyle: CSSProperties = {
  display: "block",
  padding: "4px 12px",
  borderRadius: 999,
  border: "1px solid var(--pg-border)",
  background: "var(--elevated, var(--pg-bg))",
  color: "var(--pg-fg)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
};
