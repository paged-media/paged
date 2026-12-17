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

// The automation folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ActionsPanel } from "./actions-panel";
import { KeyboardShortcutsPanel } from "./keyboard-shortcuts-panel";
import { ScriptEditorPanel } from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const AUTOMATION_PANELS = {
  scriptEditor: {
    // A designer surface since the Ask bar (ADR 221): Claude writes the
    // script, so it no longer takes a developer to use it.
    id: "paged.script-editor",
    get title() {
      return t(M.scriptEditor);
    },
    component: ScriptEditorPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  actions: {
    // Actions — record/replay a command sequence. Sits beside the REPL
    // and the script editor because it is the third member of the
    // automation family (Illustrator's "scripting / actions / plugins"
    // row); the recorder itself lives in the shell, above the dock.
    id: "paged.actions",
    get title() {
      return t(M.actions);
    },
    component: ActionsPanel,
    defaultDock: "right",
    defaultGroup: "console",
    icon: "panel-actions",
  },
  keyboardShortcuts: {
    id: "paged.keyboard-shortcuts",
    get title() {
      return t(M.keyboardShortcuts);
    },
    component: KeyboardShortcutsPanel,
    defaultDock: "right",
    defaultGroup: "workspace",
  },
} satisfies Record<string, PanelContribution>;
