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

// Edit ▸ Settings ▸ Panel-hide shortcut… (ADR 1201 D-03, amendment of
// 2026-12-17): the user's own chord for `paged.view.toggleChrome`, beside
// the host-reserved Primary+\, which always stays. The field takes the next
// key press as the chord and says at once why one is refused
// (chrome-chord.ts); Save keeps an accepted one, "Use the default only"
// removes the user's.

import { useStrings } from "@paged-media/strings";
import { useEffect, useState, type CSSProperties } from "react";

import { prettyKey } from "../chrome/menu/accelerators";
import { ModalDialog, ModalDialogTitle } from "../components/ui/modal-dialog";
import {
  createEmitter,
  scoped,
  useEditorScope,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";
import { useRegistryView } from "../state/live";
import { useRegistries } from "../state/registries-context";
import {
  checkChromeChord,
  chordOfEvent,
  DEFAULT_CHROME_CHORDS,
  setChromeToggleChord,
  useChromeToggleChord,
  type ChordCheck,
} from "./chrome-chord";
import { CHORD } from "./chrome-chord-messages";

const DIALOG = scoped("chromeChordDialog", () => createEmitter<boolean>());

/** Open `scope`'s Panel-hide shortcut dialog. */
export function openChromeChordDialog(scope: EditorScope): void {
  scope.get(DIALOG).emit(true);
}

export function ChromeChordDialog() {
  const dialog = useScoped(DIALOG);
  const [open, setOpen] = useState(false);
  useEffect(() => dialog.subscribe(setOpen), [dialog]);
  if (!open) return null;
  return <ChromeChordForm onClose={() => setOpen(false)} />;
}

function ChromeChordForm({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const registries = useRegistries();
  const keybindings = useRegistryView(registries.keybindings);
  const commands = useRegistryView(registries.commands);
  const current = useChromeToggleChord();
  const [pressed, setPressed] = useState<string | null>(current);
  const check: ChordCheck | null =
    pressed === null ? null : checkChromeChord(pressed, keybindings.list());
  const refusal =
    check && !check.ok
      ? check.reason === "taken"
        ? strings.t(CHORD.taken, {
            command: commands.get(check.by ?? "")?.title ?? check.by ?? "",
          })
        : strings.t(CHORD[check.reason])
      : null;
  const save = () => {
    if (!check?.ok) return;
    setChromeToggleChord(scope, check.key);
    onClose();
  };
  return (
    <ModalDialog
      onClose={onClose}
      data-chrome-chord=""
      style={dialogStyle}
      aria-labelledby="chrome-chord-title"
    >
      <ModalDialogTitle id="chrome-chord-title" style={titleStyle}>
        {strings.t(CHORD.title)}
      </ModalDialogTitle>
      <p style={textStyle}>
        {strings.t(CHORD.explain, {
          keys: prettyKey(DEFAULT_CHROME_CHORDS[0]),
        })}
      </p>
      <label style={labelStyle}>
        {strings.t(CHORD.yours)}
        <input
          readOnly
          data-chrome-chord-field
          aria-invalid={refusal !== null}
          aria-describedby={refusal ? "chrome-chord-refusal" : undefined}
          placeholder={strings.t(CHORD.press)}
          value={pressed === null ? "" : prettyKey(pressed)}
          onKeyDown={(e) => {
            if (e.key === "Tab" || e.key === "Escape") return;
            const chord = chordOfEvent(e);
            if (chord === null) return;
            e.preventDefault();
            e.stopPropagation();
            setPressed(chord);
          }}
          style={fieldStyle}
        />
      </label>
      {refusal !== null && (
        <p
          id="chrome-chord-refusal"
          role="alert"
          data-chrome-chord-refusal={check && !check.ok ? check.reason : ""}
          style={refusalStyle}
        >
          {refusal}
        </p>
      )}
      <div style={buttonsStyle}>
        <button
          type="button"
          data-chrome-chord-default
          disabled={current === null}
          onClick={() => {
            setChromeToggleChord(scope, null);
            onClose();
          }}
          style={{ ...secondaryStyle, marginRight: "auto" }}
        >
          {strings.t(CHORD.defaultOnly)}
        </button>
        <button type="button" onClick={onClose} style={secondaryStyle}>
          {strings.t(CHORD.cancel)}
        </button>
        <button
          type="button"
          data-chrome-chord-save
          disabled={!check?.ok}
          onClick={save}
          style={primaryStyle}
        >
          {strings.t(CHORD.save)}
        </button>
      </div>
    </ModalDialog>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const dialogStyle: CSSProperties = {
  width: 380,
  padding: 12,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text)",
  fontWeight: 600,
};

const textStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2)",
};

const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const fieldStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
};

const refusalStyle: CSSProperties = {
  margin: 0,
  padding: "4px 8px",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-warning-bed)",
  color: "var(--pg-warning-fg)",
  fontSize: "var(--dock-text)",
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
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
  fontWeight: 600,
};
