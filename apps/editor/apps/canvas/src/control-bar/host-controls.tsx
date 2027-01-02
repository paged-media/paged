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

// The host's controls of the control bar (editor ADR 1254), loaded after
// the first paint: the controls' module (./contributions) is a chunk of its
// own, so the editor's entry does not carry it (scripts/js-budget.mjs). The controls register once it
// has loaded, and again for each new set of registries; the shared style
// preview registers while a review is open (09.20). A chunk that cannot be
// loaded leaves the bar without the host's controls and says so in the
// console; the rest of the editor goes on.

import { useEffect } from "react";
import {
  useActiveStyleReview,
  type ControlGroupRegistry,
  type ControlRegistry,
  type ToolRegistry,
} from "@paged-media/shell";

const load = () => import("./contributions");

/** Run `register` from the loaded module while the effect lives. */
function registerLoaded(
  register: (m: Awaited<ReturnType<typeof load>>) => () => void,
): () => void {
  let live = true;
  let undo: (() => void) | null = null;
  load().then(
    (m) => {
      if (live) undo = register(m);
    },
    (error: unknown) => {
      console.error("control bar: the host's controls did not load", error);
    },
  );
  return () => {
    live = false;
    undo?.();
  };
}

/** Registers the host's controls, and the shared style preview while a
 *  review is open. Renders nothing. */
export function HostControls({
  registries,
}: {
  registries: {
    controls: ControlRegistry;
    controlGroups: ControlGroupRegistry;
    tools: Pick<ToolRegistry, "get">;
  };
}) {
  useEffect(
    () => registerLoaded((m) => m.registerHostControls(registries)),
    [registries],
  );
  const open = useActiveStyleReview()?.state.status === "open";
  const controls = registries.controls;
  useEffect(() => {
    if (!open) return;
    return registerLoaded((m) => m.registerSharedStylePreview(controls));
  }, [open, controls]);
  return null;
}
