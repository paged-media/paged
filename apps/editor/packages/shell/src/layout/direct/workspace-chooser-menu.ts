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

// Window ▸ Workspace as a chooser (the Direct Layout brief's 08.09 and its
// chapter 33: "Promote the heading to a workspace chooser"). A checked row
// per workspace, the workflow modes' own first, then the user's saved
// ones, above the table's Save as…, Rename…, Delete, the workspace's undo
// and Move panel…. Choosing one does what the header's selector does
// (`chooseWorkspace`): not an undo step. Each workspace is also a command,
// so search finds it ("Workspace: Review").

import { t } from "@paged-media/strings";
import { useEffect, useLayoutEffect, useRef } from "react";

import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import { useDirectLayout, type DirectLayoutState } from "./direct-layout-state";
import { namedWorkspaces } from "./layout-model";
import { DL } from "./messages";

/** The prefix of a workspace's command: `paged.workspace.choose.<key>`. */
export const CHOOSE_WORKSPACE_PREFIX = "paged.workspace.choose.";

/** The chooser's rows, in order: [key, title]. */
export function workspaceChoices(
  modes: readonly { id: string; title: string; placeholder?: boolean }[],
  activeMode: string,
  saved: readonly string[],
): [string, string][] {
  return [
    ...modes
      .filter((m) => !m.placeholder || m.id === activeMode)
      .map((m): [string, string] => [m.id, m.title]),
    ...saved.map((name): [string, string] => [name, name]),
  ];
}

/** A menu label holds no "/" (the path separator). */
const asLabel = (title: string) => title.replaceAll("/", "∕");

export function useWorkspaceChooserRows(): void {
  const registries = useRegistries();
  const modes = useRegistryView(registries.modes);
  const layout = useDirectLayout();
  const { mode } = useWorkflowMode();
  const choices = workspaceChoices(
    modes.list(),
    mode,
    namedWorkspaces(layout.layout).map((w) => w.name),
  );
  const signature = JSON.stringify(choices);
  // The latest state, for the rows' check marks and handlers (written
  // after each render, never during it; ADR 229).
  const latestRef = useRef(layout);
  useLayoutEffect(() => {
    latestRef.current = layout;
  });
  useEffect(() => {
    const rows = JSON.parse(signature) as [string, string][];
    const current = (): DirectLayoutState => latestRef.current;
    const disposables = rows.flatMap(([key, title], i) => {
      const command = `${CHOOSE_WORKSPACE_PREFIX}${key}`;
      return [
        registries.commands.register({
          id: command,
          title: t(DL.workspace, { name: title }),
          category: "Window",
          handler: () => current().chooseWorkspace(key),
        }),
        registries.menus.register({
          command,
          route: "window",
          path: "Window/Workspace",
          label: asLabel(title),
          order: -2 + i / 1000,
          group: "Workspace",
          groupLabel: "Workspace",
          checked: () => current().name === key,
        }),
      ];
    });
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, signature]);
}
