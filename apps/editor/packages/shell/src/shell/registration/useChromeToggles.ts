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

import { t } from "@paged-media/strings";
import { useEffect, useEffectEvent, useState } from "react";
import { MODIFIER_HINTS } from "../../chrome/messages";
import { placed } from "../../chrome/menu/placement";
import { canvasHasPointerFocus } from "../../focus/canvas-surface";
import {
  chordBindings,
  checkChromeChord,
  setChromeToggleChord,
  useChromeToggleChord,
} from "../../focus/chrome-chord";
import { CHORD } from "../../focus/chrome-chord-messages";
import { openChromeChordDialog } from "../../focus/ChromeChordDialog";
import {
  TAB_HIDES_PANELS_COMMAND,
  TOGGLE_CHROME_COMMAND,
  setTabHidesPanels,
  tabHidesPanels,
} from "../../focus/tab-hides-panels";
import {
  MODIFIER_HINTS_COMMAND,
  modifierHintsAlways,
  setModifierHintsAlways,
} from "../../overlays/modifier-hints";
import { contentSelectionInactive } from "../../state/commands/tool-commands";
import { scopeOf, useEditorScope } from "../../state/editor-scope";
import { COMMANDS } from "../../state/messages";
import type { PagedEditor } from "../../state/paged-editor";
import { useRegistries } from "../../state/registries-context";

/** The chrome hide, as the body reads it. */
/** Edit ▸ Settings ▸ Panel-hide shortcut… (ADR 1201 D-03, amended). */
export const CHROME_CHORD_COMMAND = "paged.preferences.chromeToggleChord";

export interface ChromeHide {
  /** The tool rail and the bars around the work area are hidden. */
  railHidden: boolean;
  /** The panels are hidden (the canvas column stays). */
  panelsHidden: boolean;
  setPanelsHidden: (hidden: boolean) => void;
}

/** Concept 1 — the chrome hide: `paged.view.toggleChrome` (Cmd/Ctrl+\)
 *  toggles the panels and the tool rail, `paged.chrome.togglePanels` the
 *  panels only; with the "Tab hides panels (InDesign)" preference on, Tab
 *  and Shift+Tab on a clicked-into canvas run them (ADR 1201, D-03). Pure
 *  state — the fixed slots simply unmount (canvas column stays). Registers
 *  the commands, their Edit ▸ Settings items and their keys. The user may
 *  add a chord of their own beside the host-reserved Cmd/Ctrl+\ (D-03's
 *  amendment of 2026-12-17, focus/chrome-chord.ts). */
export function useChromeToggles(): ChromeHide {
  const scope = useEditorScope();
  const registries = useRegistries();
  const [railHidden, setRailHidden] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(false);

  const toggleAll = (_paged: PagedEditor) => {
    const hidden = panelsHidden || railHidden;
    setPanelsHidden(!hidden);
    setRailHidden(!hidden);
  };
  const togglePanels = (_paged: PagedEditor) => {
    setPanelsHidden((v) => !v);
  };
  // The commands registered below run the toggles of the latest render.
  const onToggleAll = useEffectEvent((paged: PagedEditor) => toggleAll(paged));
  const onTogglePanels = useEffectEvent((paged: PagedEditor) =>
    togglePanels(paged),
  );

  useEffect(() => {
    // D-03 (ADR 1201, amending ADR 234's decision 2) — Tab and Shift+Tab
    // move focus, the canvas included; the chrome toggle is the command
    // `paged.view.toggleChrome` on Cmd/Ctrl+\, from anywhere. With the
    // opt-in preference "Tab hides panels (InDesign)" on, Tab is the toggle
    // again on the canvas the user clicked into (F-49): the registry's
    // `targetOwnsKey` hands Tab to a binding only from a canvas surface, and
    // this guard narrows that to the preference, a viewport that holds
    // pointer focus, and no caret in a story (a caret's Tab is a tab
    // character). Reached by keyboard, the viewport passes Tab on either
    // way, so it is never a trap. Inside an active edit context that claims
    // Tab (a sheet's grid moves its cell cursor) the toggle never sees the
    // key: EditContextController offers it to the context in the capture
    // phase and stops a claimed key.
    const chromeKeyGuard = (state: unknown) =>
      tabHidesPanels(scope) &&
      canvasHasPointerFocus() &&
      (contentSelectionInactive as (s: unknown) => boolean)(state);
    const disposables = [
      registries.commands.register({
        id: TOGGLE_CHROME_COMMAND,
        title: t(COMMANDS.toggleAll),
        category: "View",
        handler: (paged) => onToggleAll(paged as PagedEditor),
      }),
      registries.commands.register({
        id: "paged.chrome.togglePanels",
        title: t(COMMANDS.togglePanels),
        category: "View",
        handler: (paged) => onTogglePanels(paged as PagedEditor),
      }),
      registries.commands.register({
        id: TAB_HIDES_PANELS_COMMAND,
        title: t(COMMANDS.tabHidesPanels),
        category: "View",
        handler: (paged) => {
          const at = scopeOf(paged);
          setTabHidesPanels(at, !tabHidesPanels(at));
        },
      }),
      registries.menus.register(
        placed(TAB_HIDES_PANELS_COMMAND, {
          checked: (paged) => tabHidesPanels(scopeOf(paged)),
        }),
      ),
      // IC10 — the modifier hints stay past a tool's first uses.
      registries.commands.register({
        id: MODIFIER_HINTS_COMMAND,
        title: t(MODIFIER_HINTS.keepVisible),
        category: "View",
        handler: (paged) => {
          const at = scopeOf(paged);
          setModifierHintsAlways(at, !modifierHintsAlways(at));
        },
      }),
      registries.menus.register(
        placed(MODIFIER_HINTS_COMMAND, {
          checked: (paged) => modifierHintsAlways(scopeOf(paged)),
        }),
      ),
      registries.keybindings.register({
        key: "tab",
        command: TOGGLE_CHROME_COMMAND,
        when: chromeKeyGuard,
      }),
      registries.keybindings.register({
        key: "shift+tab",
        command: "paged.chrome.togglePanels",
        when: chromeKeyGuard,
      }),
      // The chord the chrome hides with, from anywhere: Primary+\ (Cmd on
      // macOS, Ctrl elsewhere), taken by no browser or system shortcut and
      // reserved by the host (no scoped binding may take it, ADR 299).
      registries.keybindings.register({
        key: "cmd+\\",
        command: TOGGLE_CHROME_COMMAND,
      }),
      registries.keybindings.register({
        key: "ctrl+\\",
        command: TOGGLE_CHROME_COMMAND,
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, scope]);

  // The user's own panel-hide chord (both Primary twins), beside the
  // host-reserved default above, re-registered when it changes.
  const chord = useChromeToggleChord();
  useEffect(() => {
    if (chord === null) return;
    const disposables = chordBindings(chord).map((key) =>
      registries.keybindings.register({ key, command: TOGGLE_CHROME_COMMAND }),
    );
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, chord]);

  // Edit ▸ Settings ▸ Panel-hide shortcut…: the dialog; with a payload
  // `{ key }` (a script, a test) the chord is checked and kept at once
  // (`key: null` goes back to the default alone), answering the check.
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: CHROME_CHORD_COMMAND,
        title: t(CHORD.command),
        category: "View",
        handler: (paged, payload) => {
          const at = scopeOf(paged);
          const key = (payload as { key?: unknown } | undefined)?.key;
          if (key === undefined) {
            openChromeChordDialog(at);
            return undefined;
          }
          if (key === null) {
            setChromeToggleChord(at, null);
            return { ok: true, key: null };
          }
          if (typeof key !== "string")
            return { ok: false, reason: "malformed" };
          const check = checkChromeChord(key, registries.keybindings.list());
          if (check.ok) setChromeToggleChord(at, check.key);
          return check;
        },
      }),
      registries.menus.register(placed(CHROME_CHORD_COMMAND)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);

  return { railHidden, panelsHidden, setPanelsHidden };
}
