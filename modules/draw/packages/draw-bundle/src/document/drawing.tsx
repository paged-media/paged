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

// Where the drawing is the document (editor ADR 1269, draw ADR 385): the
// kind of file the application opens and saves, the context that calls a
// page an artboard, and the artboard on screen and its zoom at the foot of
// the window.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { ZoomReadout } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";

import { boardStatus } from "./board-status";
import { drawingKind } from "./drawing-kind";

/** The open document is a drawing. Nothing enters it by double-click. */
export const DRAWING_CONTEXT = "drawing";

const M = defineMessages("draw.drawing", {
  label: "Drawing",
  board: "Artboard",
  boards: "Artboards",
});

/** Offer the kind, and hold its context while this editor is an application
 *  of drawings. */
export function contributeDrawing(host: BundleHost): Disposable {
  const subs: Disposable[] = [];
  const named = host.supports("shell.documentContext@1");
  if (named)
    subs.push(
      host.contribute.editContext({
        type: DRAWING_CONTEXT,
        label: t(M.label),
        entry: "doubleClick",
        matches: () => false,
        pageNoun: { one: t(M.board), other: t(M.boards) },
      }),
    );
  if (
    host.supports("contribute.documentKind@1") &&
    host.supports("document.createNative@1") &&
    host.supports("documents.exportPaged@1")
  ) {
    const kind = host.contribute.documentKind(drawingKind(host));
    subs.push(kind);
    if (kind.active) {
      if (named) {
        // The host drops it with the document it was said of.
        const hold = () => void host.shell.setDocumentContext(DRAWING_CONTEXT);
        subs.push(host.document.onDidOpen(hold));
        hold();
      }
      if (host.supports("contribute.statusItem@1")) {
        const scope = { editContext: DRAWING_CONTEXT };
        const zoom = () => host.viewport.camera().scale;
        subs.push(
          host.contribute.statusItem({
            id: "media.paged.draw.status.artboard",
            scope,
            render: boardStatus(host),
          }),
          host.contribute.statusItem({
            id: "media.paged.draw.status.zoom",
            scope,
            align: "end",
            render: () => <ZoomReadout scale={zoom} />,
          }),
        );
      }
    }
  }
  return { dispose: () => subs.forEach((s) => s.dispose()) };
}
