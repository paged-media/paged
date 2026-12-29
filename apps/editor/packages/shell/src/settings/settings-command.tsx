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

// Edit ▸ Settings ▸ All settings… without the window: its command, menu row and keys,
// and the shell's own settings bindings, all in the first load. The window
// (SettingsDialog.tsx) and its pages load when Settings first opens; every
// shell body mounts `DeferredSettingsDirectory` (layout/ShellServices.tsx).

import { useEffect } from "react";
import { defineMessages, t } from "@paged-media/strings";

import { Deferred } from "../chrome/ContainedError";
import { lazyPart } from "../chrome/lazy-part";
import { placed } from "../chrome/menu/placement";
import { scopeOf, useEditorScope } from "../state/editor-scope";
import { useRegistries } from "../state/registries-context";
import "./shell-bindings";
import { closeSettings, openSettings, useSettingsView } from "./session";

export const SETTINGS = defineMessages("settings", {
  title: "Settings",
  open: "Settings…",
  search: "Find settings, tools or document options",
  changed: "Changed from defaults · {count}",
  pages: "Settings pages",
  revert: "Revert changes",
  done: "Done",
  clearSearch: "Clear search",
  backToResults: "Back to results",
  matches: "{count, plural, one {# match} other {# matches}}",
  noMatches: "No setting, page or document option matches.",
  documentNote:
    "Document results open the relevant panel. Changes there belong to the document.",
  showShortcuts: "Settings: Shortcut lookup",
  showModels: "Settings: Models and processing",
});

// The Edit menu row's own words (its translation is the menu's).
defineMessages("menu", {
  "All settings…": "All settings…",
});

/** The command that opens the window. */
export const SETTINGS_COMMAND = "paged.settings.open";

/** Register Edit ▸ Settings ▸ All settings… for the lifetime of the calling component. */
export function useSettingsCommand(): void {
  const registries = useRegistries();
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: SETTINGS_COMMAND,
        title: t(SETTINGS.open),
        category: "Edit",
        // A payload opens a page or a control: `{ page, focus }`.
        handler: (paged: unknown, target?: unknown) =>
          openSettings(
            scopeOf(paged),
            (target ?? {}) as { page?: string; focus?: string },
          ),
      }),
      // Direct Layout MN-3 — a page of the window by command (the brief's
      // Help ▸ Keyboard shortcuts and the models' rows): the window opens
      // on that page.
      ...[
        {
          id: "paged.settings.show.shortcuts",
          title: t(SETTINGS.showShortcuts),
          category: "Edit",
          handler: (paged: unknown) =>
            openSettings(scopeOf(paged), { page: "shortcuts" }),
        },
        {
          id: "paged.settings.show.models",
          title: t(SETTINGS.showModels),
          category: "Edit",
          handler: (paged: unknown) =>
            openSettings(scopeOf(paged), { page: "models" }),
        },
      ].map((c) => registries.commands.register(c)),
      registries.menus.register(placed(SETTINGS_COMMAND)),
      // ⌘, on a Mac and Ctrl+, elsewhere, as every application's Settings.
      registries.keybindings.register({
        key: "cmd+,",
        command: SETTINGS_COMMAND,
      }),
      registries.keybindings.register({
        key: "ctrl+,",
        command: SETTINGS_COMMAND,
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}

const SettingsWindow = lazyPart(() =>
  import("./SettingsDialog").then((m) => ({ default: m.SettingsWindow })),
);

/** The command, and the window once it is open, fetched the first time. */
export function DeferredSettingsDirectory() {
  useSettingsCommand();
  const view = useSettingsView();
  const scope = useEditorScope();
  return view.open ? (
    <Deferred onFailed={() => closeSettings(scope, "revert")}>
      <SettingsWindow key={view.session} />
    </Deferred>
  ) : null;
}
