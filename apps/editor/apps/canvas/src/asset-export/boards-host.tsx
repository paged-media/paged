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

// File ▸ Export artboards… (draw ADR 385): which boards, as what. Its open
// state is in the first load; the dialog is loaded when it first opens.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  Deferred,
  documentScoped,
  lazyPart,
  useScoped,
  type EditorScope,
} from "@paged-media/shell";

const OPEN = documentScoped("exportArtboards", () => createValueStore(false));

export function openBoardExport(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

const ExportArtboards = lazyPart(() =>
  import("./boards-dialog").then((m) => ({ default: m.ExportArtboards })),
);

/** The dialog while it is open. Render once per editor. */
export function ExportArtboardsHost() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  const close = () => store.set(false);
  return open ? (
    <Deferred onFailed={close}>
      <ExportArtboards onClose={close} />
    </Deferred>
  ) : null;
}
