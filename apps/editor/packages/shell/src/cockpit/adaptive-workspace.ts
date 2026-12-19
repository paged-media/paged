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

// The preference to adapt the workspace to the window (editor ADR "Docks
// are resizable and the workspace adapts"; UX audit F-55). On by default:
// the docks give way to the canvas by the width the editor is GIVEN
// (layout/direct/allocation.tsx), never by the browser window. Off, both
// docks stay docked at their chosen widths at every width, nothing given
// way for the canvas — for a user who sizes the window to the docks and
// wants them to stay. Edit ▸ Settings ▸ "Adapt the workspace to the window"
// switches it, and the browser suite boots with it off unless a spec is
// about the workspace (`openCanvas`'s `adaptiveWorkspace`), so the panels'
// specs read the same layout at the suite's 1280 px window.

import { useEffect } from "react";
import { defineMessages, t } from "@paged-media/strings";

import { scopeOf, type EditorScope } from "../state/editor-scope";
import { flagCodec, liveSetting, storedSetting } from "../state/stored-setting";
import { useRegistries } from "../state/registries-context";
import { placed } from "../chrome/menu/placement";

const ADAPTIVE_KEY = "paged.adaptiveWorkspace";

export const ADAPTIVE_WORKSPACE_COMMAND = "paged.view.adaptiveWorkspace";

/** On unless "off" is stored (any other text reads as on). */
export const ADAPTIVE_WORKSPACE_SETTING = liveSetting(
  storedSetting<boolean>(ADAPTIVE_KEY, true, undefined, {
    codec: flagCodec("on", "off"),
  }),
);

export function isAdaptiveWorkspace(scope: EditorScope): boolean {
  return ADAPTIVE_WORKSPACE_SETTING.get(scope);
}

/** Switch it and remember the choice. */
export function setAdaptiveWorkspace(scope: EditorScope, on: boolean): void {
  ADAPTIVE_WORKSPACE_SETTING.set(scope, on);
}

/** Whether this component's editor adapts its workspace to its width. */
export function useAdaptiveWorkspace(): boolean {
  return ADAPTIVE_WORKSPACE_SETTING.use();
}

const M = defineMessages("shell.adaptiveWorkspace", {
  title: "Adapt the workspace to the window",
});

defineMessages("menu", {
  "Adapt the workspace to the window": "Adapt the workspace to the window",
});

/** Register the toggle and its Edit ▸ Settings row for the lifetime of the
 *  calling component (the shell). */
export function useAdaptiveWorkspaceCommand(): void {
  const registries = useRegistries();
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: ADAPTIVE_WORKSPACE_COMMAND,
        title: t(M.title),
        category: "View",
        handler: (paged) => {
          const scope = scopeOf(paged);
          setAdaptiveWorkspace(scope, !isAdaptiveWorkspace(scope));
        },
      }),
      registries.menus.register(
        placed(ADAPTIVE_WORKSPACE_COMMAND, {
          checked: (paged) => isAdaptiveWorkspace(scopeOf(paged)),
        }),
      ),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}
