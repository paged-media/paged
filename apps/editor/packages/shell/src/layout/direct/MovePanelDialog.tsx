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

// "Move panel…" (the brief's 07.02): the destinations a drag offers, as a
// form, so a keyboard user can do everything a drag can. It lists each
// group of each dock ("Right · Paragraph · 2 tabs") and a new group at the
// end of each dock, the position among the chosen group's tabs ("After
// Text wrap"), and "Keep <panel> visible" (the pin). Moving is one
// workspace undo step, the moved tab takes the focus, and the toast offers
// Undo (Window ▸ Undo workspace change too).
//
// Opened from a group's ⋯ menu and from the command `paged.workspace.
// movePanel` (the palette), for the panel shown last.

import { Deferred } from "../../chrome/ContainedError";
import { lazyPart, useWarm } from "../../chrome/lazy-part";
import { useDirectLayout } from "./direct-layout-state";
import { locate } from "./layout-model";

const loadForm = () => import("./MovePanelForm");
const MovePanelForm = lazyPart(loadForm);

export function MovePanelDialog() {
  const layout = useDirectLayout();
  useWarm(loadForm);
  const tabId = layout.moveRequest;
  if (tabId === null || !locate(layout.workspace, tabId)) return null;
  return (
    <Deferred onFailed={() => layout.requestMove(null)}>
      <MovePanelForm key={tabId} tabId={tabId} />
    </Deferred>
  );
}
