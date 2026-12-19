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

// The control bar with the host's controls registered, wide enough that no
// group goes to More, and the workspace (workflow mode) it shows: for the
// tests of what a workspace's bar says beside the panels.

import { useEffect } from "react";
import { useRegistries, useWorkflowMode } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";

import { registerHostControls } from "../../../src/control-bar/contributions";
import type { PanelHarness } from "../harness";

let setMode: (mode: string) => void = () => {};

export function WorkspaceBar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const workflow = useWorkflowMode();
  useEffect(() => {
    setMode = workflow.setMode;
  });
  return <ControlBar width={3200} />;
}

/** Show a workspace's bar ("prepress" is Check). */
export async function showWorkspace(
  h: PanelHarness<unknown>,
  mode: string,
): Promise<void> {
  await h.act(() => setMode(mode));
  await h.settle();
}

/** A button or a readout of the bar, by its control's id. */
export function barControl<E extends HTMLElement = HTMLButtonElement>(
  h: PanelHarness<unknown>,
  id: string,
): E {
  const el = h.root.querySelector<E>(
    `[data-paged-control-bar] [data-control-field="${id}"]`,
  );
  if (!el) throw new Error(`the bar has no control "${id}"`);
  return el;
}
