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

import { useEffect, useRef } from "react";
import type { ModeContribution } from "../../registries/mode";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";

/** Cockpit — register the app's workflow modes, and keep the active mode
 *  one that is registered. */
export function useWorkflowModes(modes: ModeContribution[] | undefined): void {
  const registries = useRegistries();
  const { mode: workflowMode, setMode: setWorkflowMode } = useWorkflowMode();

  // Ref-guarded: the registry throws on duplicate ids and HMR re-runs
  // effects.
  const modesRegistered = useRef(false);
  useEffect(() => {
    if (!modes || modes.length === 0) return;
    if (modesRegistered.current) return;
    modesRegistered.current = true;
    const disposables = modes.map((m) => registries.modes.register(m));
    return () => {
      for (const d of disposables) d.dispose();
      modesRegistered.current = false;
    };
  }, [registries, modes]);

  // A stored mode this editor does not have (another preset's, or one the
  // app no longer registers) falls back to the first registered mode, so
  // the cockpit never reads the slots of a mode that is not there.
  const modeView = useRegistryView(registries.modes);
  useEffect(() => {
    const registered = modeView.list();
    if (registered.length > 0 && !modeView.get(workflowMode)) {
      setWorkflowMode(registered[0]!.id);
    }
  }, [modeView, workflowMode, setWorkflowMode]);
}
