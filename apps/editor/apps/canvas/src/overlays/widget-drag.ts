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

// The drag of a widget an overlay draws on the canvas (a corner's radius, a
// polygon's sides, a pie's angle): a session of the interaction coordinator
// like any other press (editor ADRs 1210 and 1260). Escape, a window that
// loses the focus, another document or tool and the browser taking the
// pointer end it with nothing written; a second pointer is not its own.

import {
  useEscapeHandler,
  useInteractionCoordinator,
} from "@paged-media/shell";
import { useEffect, useRef } from "react";

export interface WidgetDrag {
  /** The session's kind, for the trace. */
  kind: string;
  move(e: PointerEvent): void;
  /** Once, at the end: `commit` for the release, false for anything else. */
  end(commit: boolean): void;
}

/** `start` a drag at a widget's pointer-down; false when another press
 *  holds the pointer. One at a time. */
export function useWidgetDrag() {
  const interactions = useInteractionCoordinator();
  /** Ends the drag that is running, with nothing written. */
  const cancelRef = useRef<(() => void) | null>(null);

  const start = (
    { pointerId, pointerType }: { pointerId: number; pointerType: string },
    drag: WidgetDrag,
  ): boolean => {
    const finish = (commit: boolean) => {
      if (cancelRef.current !== cancel) return;
      cancelRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      drag.end(commit);
    };
    const session = interactions.begin({
      owner: "canvas-transform",
      kind: drag.kind,
      pointerId,
      pointerType,
      mutating: true,
      onAbort: () => finish(false),
    });
    if (!session) return false;
    const cancel = () => {
      finish(false);
      interactions.end(session, "cancel");
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      interactions.transition(session, "previewing");
      drag.move(e);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      drag.move(e);
      finish(true);
      interactions.end(session, "commit");
    };
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel();
    };
    cancelRef.current = cancel;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return true;
  };

  useEscapeHandler({
    id: "paged.widget.drag",
    tier: "transient",
    isActive: () => cancelRef.current !== null,
    resolve: () => cancelRef.current?.(),
  });
  // The overlay goes: its drag has nothing left to show.
  useEffect(() => () => cancelRef.current?.(), []);

  return start;
}
