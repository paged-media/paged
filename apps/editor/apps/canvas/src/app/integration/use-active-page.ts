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

import { useEffect } from "react";
import { CanvasClient, type Camera } from "@paged-media/client";
import { pageTargetFor } from "../../commands/insert";
import type { CameraContext, DocumentState, PagesService } from "./types";

export function useActivePage({
  client,
  handle,
  camera,
  viewportSize,
  pages,
}: {
  client: CanvasClient;
  handle: DocumentState["handle"];
  camera: Camera;
  viewportSize: CameraContext["viewportSize"];
  pages: PagesService;
}): void {
  // Tell the client which page the user is on, so plugins can ask.
  //
  // `host.document.meta().activePage` is how every first-party bundle
  // picks the page it mints into — paged.web, paged.data, paged.doc,
  // paged.draw and paged.sheet all read it and fall back to `pages[0]`.
  // The ENGINE always answers null (it does not track application
  // state and says so), and nothing here folded the answer back in, so
  // that fallback was the only branch: on a multi-page document every
  // plugin dropped its work onto page 1 regardless of where the user
  // was looking. `MoveNode`'s reparenting is deliberately off the wire,
  // so it could not even be corrected afterwards.
  //
  // The page is the one `paged.insert.*` already targets — viewport
  // centre, then the containing page, then the nearest — so the host's
  // own insert verbs and a plugin's insert now agree about "here",
  // which is the property that was actually missing.
  useEffect(() => {
    const target = pageTargetFor({ handle, camera, viewportSize });
    client.setActivePage(target?.pageId ?? null);
    // v70 — the same page, for `host.viewport.activePage` and its event.
    pages.publishActivePage(target?.pageId ?? null);
  }, [client, handle, camera, viewportSize, pages]);
}
