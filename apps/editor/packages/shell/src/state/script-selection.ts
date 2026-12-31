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

// A selection a SCRIPT makes reaches the shell.
//
// `paged.setElementSelection([...])` / `paged.clearSelection()` move the
// ENGINE's selection inside the worker. Every script run ends in a
// `scriptResult` reply, whoever started it (Script panel, console,
// playground, the assistant, a plugin's script bridge), and the reply names
// the items selected when the run left another selection than it found
// (engine ADR 1538); so does the `requestHostObjects` with which it asks for
// a module's command, which may act on the selection. It is followed the way
// a click is: the selection, then its geometry. A run that left the
// selection alone (every check, every read behind a panel) names none, so
// nothing moves: neither the shell's selection nor what a plug-in was told
// is selected.

import type {
  CanvasClient,
  ElementGeometryItem,
  ElementId,
} from "@paged-media/client";

type Client = Pick<CanvasClient, "subscribe" | "elementGeometry">;

export interface ScriptSelectionSink {
  setElementSelection(ids: ElementId[]): void;
  setElementGeometry(items: ElementGeometryItem[]): void;
}

/** Follow selections scripts make; returns the unsubscribe. */
export function followScriptSelection(
  client: Client,
  sink: ScriptSelectionSink,
): () => void {
  // The last selection followed: the geometry of an earlier one is stale.
  let latest: readonly ElementId[] | null = null;

  const off = client.subscribe((msg) => {
    if (msg.kind === "elementSelectionApplied" || msg.kind === "documentLoaded")
      latest = null;
    const script =
      msg.kind === "scriptResult" || msg.kind === "requestHostObjects";
    const ids = script ? msg.payload.selection : null;
    if (!ids) return;
    latest = ids;
    sink.setElementSelection(ids);
    client.elementGeometry(ids).then(
      (items) => {
        if (latest === ids) sink.setElementGeometry(items);
      },
      () => {
        // Geometry is selection chrome; the selection itself is set.
      },
    );
  });
  return () => {
    latest = null;
    off();
  };
}
