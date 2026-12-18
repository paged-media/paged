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

import { useEffect, useLayoutEffect } from "react";
import type { CanvasClient } from "@paged-media/client";
import { setDocumentSaver, setEngineRestart } from "@paged-media/shell";
import { PAGED_FILE_SAVE_PAGED } from "../../commands/app";
import { hostCommands, type EditorInstance } from "../instance";
import { useSubmitGate } from "../../panels/data/template/submit-gate";
import type { Registries } from "./types";

/** The host's own wiring: its actions as commands, its restart and the
 *  save the replace question runs. */
export function useHostWiring(
  instance: EditorInstance,
  registries: Registries,
  client: CanvasClient | null = null,
): void {
  // Direct Layout 22.19 — Submit waits for the template's required
  // fields; read only where the host has a Submit.
  const gate = useSubmitGate(instance.actions.submit ? client : null);
  // Editor ADR 1253 — the host's permissions, as denials, before the first
  // paint: what the host withheld is never drawn, offered or run.
  useLayoutEffect(() => {
    if (instance.denials.length > 0)
      registries.features.deny?.(instance.denials);
  }, [instance, registries]);
  // Host actions as commands (docs/composable-editor.md §8.3): registered
  // only when the host supplies them, so a profile can place them in a
  // region (the actions bar, the header) and a feature can switch them off.
  // Registered anew when the template's gate moves, so every view of the
  // commands (the actions bar's Submit) re-reads its applicability.
  useEffect(() => {
    const host = hostCommands(instance.actions, instance.scope, gate);
    const disposables = host.map((c) => registries.commands.register(c));
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [instance, registries, gate]);
  // The host's restart is what the engine-failure notice offers in an
  // embedded editor, which never reloads its host's page.
  useEffect(() => {
    const restart = instance.actions.restart;
    if (!restart) return;
    setEngineRestart(instance.scope, () => restart());
    return () => setEngineRestart(instance.scope, null);
  }, [instance]);
  // ADR 230 — the replace question's Save is the save Cmd+S runs.
  useEffect(
    () =>
      setDocumentSaver(instance.scope, async () => {
        await registries.commands.invoke(PAGED_FILE_SAVE_PAGED);
      }),
    [instance.scope, registries],
  );
}
