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

// Focus workspace options (the brief's 07.12), in the Direct Layout body:
// which regions stay visible while focused, then Enter focus. View ▸ Focus
// workspace options… opens it; the Focus command itself (Cmd/Ctrl+., the
// shelf's full-screen button) still toggles at once with the regions
// chosen last.
//
// Preview (W) and print simulation are shown as they are: Focus never
// changes them (nor the fit), so they read "Not changed by Focus". The
// return line names the shortcut this platform runs Focus with, read from
// the keybindings.

import { useStrings } from "@paged-media/strings";
import { useEffect, useState, type CSSProperties } from "react";

import {
  setFocusWorkspace,
  useFocusWorkspaceKey,
} from "../../cockpit/focus-workspace";
import {
  ModalDialog,
  ModalDialogTitle,
} from "../../components/ui/modal-dialog";
import { useCanvasClient } from "../../state/canvas-client-context";
import {
  createEmitter,
  scopeOf,
  scoped,
  useEditorScope,
  useScoped,
} from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { useOptionalScreenMode } from "../../state/screen-mode-context";
import { FOCUS } from "./focus-messages";
import {
  FOCUS_REGION_KEYS,
  setFocusRegions,
  useFocusRegions,
  type FocusRegions,
} from "./focus-regions";

export const FOCUS_OPTIONS_COMMAND = "paged.view.focusWorkspaceOptions";

const DIALOG = scoped("focusOptionsDialog", () => createEmitter<boolean>());

const REGION_LABEL = {
  contextToolbar: FOCUS.contextToolbar,
  toolRail: FOCUS.toolRail,
  docks: FOCUS.docks,
  shelf: FOCUS.shelf,
} as const;

/** Register View ▸ Focus workspace options… for the calling body. */
export function useFocusOptionsCommand(): void {
  const registries = useRegistries();
  const strings = useStrings();
  const title = strings.t(FOCUS.options);
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: FOCUS_OPTIONS_COMMAND,
        title,
        category: "View",
        handler: (paged) => scopeOf(paged).get(DIALOG).emit(true),
      }),
      // The Direct Layout body's own row, registered while it is mounted
      // (as its Window ▸ Undo workspace change): a placement table's row
      // would be an orphan in the cockpit's menus, which the menu tree's
      // snapshot holds.
      registries.menus.register({
        path: "View/Focus workspace options…",
        command: FOCUS_OPTIONS_COMMAND,
        order: 96,
        group: "workspace",
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, title]);
}

/** The options dialog; renders nothing while closed. */
export function FocusOptionsDialog() {
  const dialog = useScoped(DIALOG);
  const [open, setOpen] = useState(false);
  useEffect(() => dialog.subscribe(setOpen), [dialog]);
  if (!open) return null;
  return <FocusOptionsForm onClose={() => setOpen(false)} />;
}

function FocusOptionsForm({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const kept = useFocusRegions();
  const [draft, setDraft] = useState<FocusRegions>(kept);
  const key = useFocusWorkspaceKey();
  const screen = useOptionalScreenMode();
  const proof = useProofProfile();
  const preview = screen?.screenMode === "preview";
  const enter = () => {
    setFocusRegions(scope, draft);
    onClose();
    // Once the dialog has handed the focus back to its opener: that is
    // the owner Focus returns it to.
    setTimeout(() => setFocusWorkspace(scope, true), 0);
  };
  return (
    <ModalDialog
      onClose={onClose}
      data-focus-options=""
      style={dialogStyle}
      aria-labelledby="focus-options-title"
    >
      <ModalDialogTitle id="focus-options-title" style={titleStyle}>
        {strings.t(FOCUS.title)}
      </ModalDialogTitle>
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>{strings.t(FOCUS.visible)}</legend>
        {FOCUS_REGION_KEYS.map((region) => (
          <label key={region} style={rowStyle}>
            <span>{strings.t(REGION_LABEL[region])}</span>
            <input
              type="checkbox"
              role="switch"
              data-focus-region={region}
              checked={draft[region]}
              onChange={(e) =>
                setDraft((d) => ({ ...d, [region]: e.target.checked }))
              }
            />
          </label>
        ))}
      </fieldset>
      <dl style={stateStyle} aria-label={strings.t(FOCUS.independent)}>
        <div style={rowStyle} data-focus-independent="preview">
          <dt>{strings.t(FOCUS.preview)}</dt>
          <dd style={valueStyle}>
            {strings.t(preview ? FOCUS.on : FOCUS.off)}
            <kbd style={kbdStyle}>W</kbd>
          </dd>
        </div>
        <div style={rowStyle} data-focus-independent="simulate-print">
          <dt>{strings.t(FOCUS.simulatePrint)}</dt>
          <dd style={valueStyle}>{proof ?? strings.t(FOCUS.off)}</dd>
        </div>
      </dl>
      <p style={returnStyle} data-focus-return-key>
        {strings.t(FOCUS.returnTo)}
        {key !== null && <kbd style={kbdStyle}>{key}</kbd>}
      </p>
      <p style={noteStyle}>{strings.t(FOCUS.note)}</p>
      <div style={buttonsStyle}>
        <button type="button" onClick={onClose} style={secondaryStyle}>
          {strings.t(FOCUS.cancel)}
        </button>
        <button
          type="button"
          data-focus-enter
          onClick={enter}
          style={primaryStyle}
        >
          {strings.t(FOCUS.enter)}
        </button>
      </div>
    </ModalDialog>
  );
}

/** The proof profile print simulation uses now, or null when it is off. */
function useProofProfile(): string | null {
  const client = useCanvasClient();
  const [profile, setProfile] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void client
      .documentMeta()
      .then((m) => {
        if (live) setProfile(m.proofProfileName ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client]);
  return profile;
}

// ── visuals: theme roles and density variables only ──────────────────

const dialogStyle: CSSProperties = {
  width: 360,
  padding: "var(--density-inset, 12px)",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
};

const fieldsetStyle: CSSProperties = {
  margin: 0,
  padding: 0,
  border: "none",
  display: "flex",
  flexDirection: "column",
  gap: 6,
};

const legendStyle: CSSProperties = {
  padding: 0,
  marginBottom: 4,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  margin: 0,
};

const stateStyle: CSSProperties = {
  margin: 0,
  display: "flex",
  flexDirection: "column",
  gap: 6,
  paddingTop: 8,
  borderTop: "1px solid var(--pg-group-perimeter)",
};

const valueStyle: CSSProperties = {
  margin: 0,
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  color: "var(--pg-text-secondary)",
};

const returnStyle: CSSProperties = {
  margin: 0,
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const noteStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const kbdStyle: CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: 11,
  padding: "0 4px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  color: "var(--pg-text-secondary)",
};

const buttonsStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};

const secondaryStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 12px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
  fontWeight: 600,
};
