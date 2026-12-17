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

// Named workspaces (the brief's 07.04): Save workspace as…, Rename
// workspace… and Reset workspace…, from the header's workspace selector
// and Window ▸ Workspace. A workspace keeps the panel groups, their order,
// the docks' widths and, as chosen, the tool rail's and the control bar's
// pins; never a selection, a draft or a proof setting. What a narrow
// window hides for now is not the user's: the arrangement is saved as the
// user arranged it (layout-model.ts, `saveNamedWorkspace`).
//
// A name already taken offers Replace, with what replacing changes in the
// old arrangement, or another name; Reset shows what it changes before it
// does it. Saving, renaming, deleting and resetting are workspace undo
// steps; choosing a workspace is not.

import { useStrings } from "@paged-media/strings";
import {
  useId,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
} from "react";

import {
  ModalDialog,
  ModalDialogTitle,
} from "../../components/ui/modal-dialog";
import { useScoped } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useDirectLayout } from "./direct-layout-state";
import {
  describeWorkspaceChanges,
  INCLUDE_ALL,
  isNamed,
  nameTaken,
  resetArrangement,
  workspaceOf,
  type TabWhere,
  type WorkspaceChange,
  type WorkspaceIncludes,
} from "./layout-model";
import { DL } from "./messages";
import {
  WORKSPACE_DIALOG,
  type WorkspaceDialogKind,
} from "./workspace-dialog-store";

export function WorkspaceDialogs() {
  const store = useScoped(WORKSPACE_DIALOG);
  const request = useSyncExternalStore(store.subscribe, store.get, store.get);
  const layout = useDirectLayout();
  if (request === null) return null;
  const close = () => store.set(null);
  const named = isNamed(layout.layout.workspaces[layout.name]);
  const kind: WorkspaceDialogKind | null =
    request.kind === "rename" && !named ? null : request.kind;
  if (kind === "save") return <SaveDialog key={request.n} onClose={close} />;
  if (kind === "rename")
    return <RenameDialog key={request.n} onClose={close} />;
  if (kind === "reset") return <ResetDialog key={request.n} onClose={close} />;
  return null;
}

/** The words for the workspace dialogs: names, titles and changes. */
function useWorkspaceWords() {
  const strings = useStrings();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const modes = useRegistryView(registries.modes);
  const layout = useDirectLayout();
  const shows = (id: string) =>
    panels.get(id) !== undefined && features.allows("panel", id);
  const title = (id: string) => panels.get(id)?.title ?? id;
  const modeList = modes.list().map((m) => ({ id: m.id, title: m.title }));
  const displayName = (key: string) =>
    isNamed(layout.layout.workspaces[key])
      ? key
      : (modes.get(key)?.title ?? key);
  const where = (w: TabWhere) =>
    strings.t(DL.changeWhere, {
      side: strings.t(w.dock === "left" ? DL.sideLeft : DL.sideRight),
      group: title(w.group),
    });
  const wordChange = (c: WorkspaceChange): string => {
    switch (c.kind) {
      case "moved":
        return strings.t(DL.changeMoved, {
          panel: title(c.panel),
          from: where(c.from),
          to: where(c.to),
        });
      case "added":
        return strings.t(DL.changeAdded, {
          panel: title(c.panel),
          to: where(c.to),
        });
      case "removed":
        return strings.t(DL.changeRemoved, {
          panel: title(c.panel),
          from: where(c.from),
        });
      case "width":
        return strings.t(DL.changeWidth, {
          dock: strings.t(c.dock === "left" ? DL.leftDock : DL.rightDock),
          from: c.from,
          to: c.to,
        });
      case "pinned":
        return strings.t(c.pinned ? DL.changePinned : DL.changeUnpinned, {
          panel: title(c.panel),
        });
    }
  };
  return { strings, layout, shows, modeList, displayName, wordChange };
}

function Changes({
  changes,
  empty,
  word,
}: {
  changes: readonly WorkspaceChange[];
  empty: string;
  word(c: WorkspaceChange): string;
}) {
  if (changes.length === 0)
    return (
      <p style={hintStyle} data-dl-workspace-changes="">
        {empty}
      </p>
    );
  return (
    <ul style={changesStyle} data-dl-workspace-changes={changes.length}>
      {changes.map((c, i) => (
        <li key={i}>{word(c)}</li>
      ))}
    </ul>
  );
}

function SaveDialog({ onClose }: { onClose(): void }) {
  const w = useWorkspaceWords();
  const { strings, layout } = w;
  const ids = useId();
  const [name, setName] = useState("");
  const [include, setInclude] = useState<WorkspaceIncludes>(INCLUDE_ALL);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const taken =
    trimmed === "" ? null : nameTaken(layout.layout, trimmed, w.modeList);
  // The duplicate the form shows its choice for: asked once Save is
  // pressed on a taken name.
  const [asked, setAsked] = useState<string | null>(null);
  const duplicate = asked !== null && asked === taken ? taken : null;
  const hides = layout.allocation.autoCollapsed.length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (trimmed === "") {
      setError(strings.t(DL.nameNeeded));
      return;
    }
    if (taken !== null) {
      setAsked(taken);
      return;
    }
    layout.saveWorkspaceAs(trimmed, include);
    onClose();
  };
  const changes =
    duplicate === null
      ? []
      : describeWorkspaceChanges(
          workspaceOf(layout.layout, duplicate),
          layout.workspace,
          w.shows,
        );

  return (
    <ModalDialog
      onClose={onClose}
      data-dl-workspace-dialog="save"
      aria-labelledby={`${ids}-title`}
      style={dialogStyle}
    >
      <form onSubmit={submit} style={formStyle}>
        <ModalDialogTitle id={`${ids}-title`} style={titleStyle}>
          {strings.t(DL.saveTitle)}
        </ModalDialogTitle>
        <label style={fieldStyle}>
          <span style={labelStyle}>{strings.t(DL.workspaceName)}</span>
          <input
            data-dl-workspace-name
            value={name}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- a one-field form: naming starts at once
            autoFocus
            aria-invalid={error !== null || undefined}
            aria-describedby={error !== null ? `${ids}-error` : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            style={inputStyle}
          />
        </label>
        {error !== null && (
          <p id={`${ids}-error`} role="alert" style={errorStyle}>
            {error}
          </p>
        )}
        <fieldset style={fieldsetStyle}>
          <legend style={labelStyle}>{strings.t(DL.includeHeading)}</legend>
          <label style={checkStyle}>
            <input type="checkbox" checked disabled />
            {strings.t(DL.includeAlways)}
          </label>
          <label style={checkStyle}>
            <input
              type="checkbox"
              data-dl-include="toolPins"
              checked={include.toolPins}
              onChange={(e) =>
                setInclude({ ...include, toolPins: e.target.checked })
              }
            />
            {strings.t(DL.includeToolPins)}
          </label>
          <label style={checkStyle}>
            <input
              type="checkbox"
              data-dl-include="barPins"
              checked={include.barPins}
              onChange={(e) =>
                setInclude({ ...include, barPins: e.target.checked })
              }
            />
            {strings.t(DL.includeBarPins)}
          </label>
        </fieldset>
        {hides && (
          <p style={hintStyle} data-dl-saves-docked>
            {strings.t(DL.savesDocked)}
          </p>
        )}
        <p style={hintStyle}>{strings.t(DL.neverSaved)}</p>
        {duplicate !== null && (
          <div
            role="group"
            data-dl-duplicate={duplicate}
            style={duplicateStyle}
          >
            <p role="alert" style={{ margin: 0 }}>
              {strings.t(DL.duplicateName, { name: w.displayName(duplicate) })}
            </p>
            <p style={hintStyle}>{strings.t(DL.replaceChanges)}</p>
            <Changes
              changes={changes}
              empty={strings.t(DL.nothingChanges)}
              word={w.wordChange}
            />
            <div style={buttonsStyle}>
              <button
                type="button"
                data-dl-other-name
                onClick={() => {
                  setAsked(null);
                  document
                    .querySelector<HTMLInputElement>("[data-dl-workspace-name]")
                    ?.select();
                }}
                style={secondaryStyle}
              >
                {strings.t(DL.otherName)}
              </button>
              <button
                type="button"
                data-dl-replace
                onClick={() => {
                  layout.saveWorkspaceAs(duplicate, include);
                  onClose();
                }}
                style={primaryStyle}
              >
                {strings.t(DL.replace)}
              </button>
            </div>
          </div>
        )}
        {duplicate === null && (
          <div style={buttonsStyle}>
            <button type="button" onClick={onClose} style={secondaryStyle}>
              {strings.t(DL.cancel)}
            </button>
            <button type="submit" data-dl-save style={primaryStyle}>
              {strings.t(DL.save)}
            </button>
          </div>
        )}
      </form>
    </ModalDialog>
  );
}

function RenameDialog({ onClose }: { onClose(): void }) {
  const w = useWorkspaceWords();
  const { strings, layout } = w;
  const ids = useId();
  const from = layout.name;
  const [name, setName] = useState(from);
  const trimmed = name.trim();
  const taken =
    trimmed === "" ? null : nameTaken(layout.layout, trimmed, w.modeList, from);
  const problem =
    trimmed === ""
      ? strings.t(DL.nameNeeded)
      : taken !== null
        ? strings.t(DL.duplicateName, { name: w.displayName(taken) })
        : null;
  return (
    <ModalDialog
      onClose={onClose}
      data-dl-workspace-dialog="rename"
      aria-labelledby={`${ids}-title`}
      style={dialogStyle}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (problem !== null) return;
          layout.renameWorkspace(from, trimmed);
          onClose();
        }}
        style={formStyle}
      >
        <ModalDialogTitle id={`${ids}-title`} style={titleStyle}>
          {strings.t(DL.renameTitle)}
        </ModalDialogTitle>
        <label style={fieldStyle}>
          <span style={labelStyle}>{strings.t(DL.workspaceName)}</span>
          <input
            data-dl-workspace-name
            value={name}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- a one-field form: naming starts at once
            autoFocus
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem !== null ? `${ids}-error` : undefined}
            onChange={(e) => setName(e.target.value)}
            style={inputStyle}
          />
        </label>
        {problem !== null && trimmed !== from && (
          <p id={`${ids}-error`} role="alert" style={errorStyle}>
            {problem}
          </p>
        )}
        <div style={buttonsStyle}>
          <button type="button" onClick={onClose} style={secondaryStyle}>
            {strings.t(DL.cancel)}
          </button>
          <button
            type="submit"
            data-dl-rename
            disabled={problem !== null || trimmed === from}
            style={primaryStyle}
          >
            {strings.t(DL.rename)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

function ResetDialog({ onClose }: { onClose(): void }) {
  const w = useWorkspaceWords();
  const { strings, layout } = w;
  const ids = useId();
  const changes = describeWorkspaceChanges(
    layout.workspace,
    resetArrangement(layout.workspace),
    w.shows,
  );
  const name = w.displayName(layout.name);
  return (
    <ModalDialog
      onClose={onClose}
      data-dl-workspace-dialog="reset"
      aria-labelledby={`${ids}-title`}
      style={dialogStyle}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          layout.resetWorkspace();
          onClose();
        }}
        style={formStyle}
      >
        <ModalDialogTitle id={`${ids}-title`} style={titleStyle}>
          {strings.t(DL.resetTitle, { name })}
        </ModalDialogTitle>
        <p style={hintStyle}>{strings.t(DL.resetChanges)}</p>
        <Changes
          changes={changes}
          empty={strings.t(DL.nothingChanges)}
          word={w.wordChange}
        />
        <p style={hintStyle}>{strings.t(DL.undoFromWindow)}</p>
        <div style={buttonsStyle}>
          <button type="button" onClick={onClose} style={secondaryStyle}>
            {strings.t(DL.cancel)}
          </button>
          <button
            type="submit"
            data-dl-reset
            disabled={changes.length === 0}
            style={primaryStyle}
          >
            {strings.t(DL.reset)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const dialogStyle: CSSProperties = {
  width: 420,
  padding: "16px 18px",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const formStyle: CSSProperties = { display: "grid", gap: 12 };

const titleStyle: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 600 };

const fieldStyle: CSSProperties = { display: "grid", gap: 4 };

const labelStyle: CSSProperties = {
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const inputStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const fieldsetStyle: CSSProperties = {
  display: "grid",
  gap: 6,
  margin: 0,
  padding: 0,
  border: "none",
};

const checkStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const hintStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const errorStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-destructive)",
  fontSize: 12,
};

const changesStyle: CSSProperties = {
  margin: 0,
  paddingLeft: 18,
  display: "grid",
  gap: 2,
  fontSize: 12,
};

const duplicateStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  padding: 10,
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-warning-bed)",
  color: "var(--pg-warning-fg)",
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
