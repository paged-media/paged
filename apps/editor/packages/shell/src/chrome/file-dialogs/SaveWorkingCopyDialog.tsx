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

// Save a working copy (Direct Layout 13.11). Where the bytes go when the
// document has no `.paged` of its own: a `.paged` file the person chooses
// (`showSaveFilePicker`, asked from the dialog's own button so the browser
// counts the press as theirs), this browser's library, or, where the
// browser can only hand out a download, a download the dialog names as
// one. A cancelled picker keeps the dialog open and says nothing was saved;
// Cancel, Escape and the backdrop answer Cancel. Whether the copy becomes
// the destination of later saves is the person's choice, and it is made
// the destination only after the write landed (the save does that).

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useStrings } from "@paged-media/strings";
import { KitCheckbox } from "@paged-media/ui";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEditorScope } from "../../state/editor-scope";
import {
  canChooseSaveLocation,
  pickPagedDestination,
} from "../../state/open-file-handle";
import { useRegistries } from "../../state/registries-context";
import {
  attachWorkingCopySurface,
  currentWorkingCopy,
  subscribeSaveDialogs,
  type PendingWorkingCopy,
} from "../../state/save-dialogs";
import { WORKING_COPY } from "./messages";
import {
  choiceStyle,
  columnStyle,
  defStyle,
  factsStyle,
  fieldStyle,
  kickerStyle,
  noteStyle,
  statusStyle,
  termStyle,
} from "./styles";

/** The command the "Update the original…" row reviews before it writes an
 *  IDML (13.21). */
const EXPORT_IDML_COPY = "paged.file.saveAsIdml";

export function SaveWorkingCopyDialog() {
  const scope = useEditorScope();
  useEffect(() => attachWorkingCopySurface(scope), [scope]);
  const subscribe = (l: () => void) => subscribeSaveDialogs(scope, l);
  const read = () => currentWorkingCopy(scope);
  const pending = useSyncExternalStore(subscribe, read, read);
  return pending ? (
    <WorkingCopyQuestion key={pending.id} pending={pending} />
  ) : null;
}

type Destination = "file" | "library";

function WorkingCopyQuestion({ pending }: { pending: PendingWorkingCopy }) {
  const strings = useStrings();
  const registries = useRegistries();
  const id = useId();
  const [destination, setDestination] = useState<Destination>("file");
  const [name, setName] = useState(pending.suggestedName);
  const [future, setFuture] = useState(pending.futureSaves);
  const [cancelledPicker, setCancelledPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const canPick = canChooseSaveLocation();
  const first = pending.purpose === "first-save";
  const fileName = /\.paged$/i.test(name.trim())
    ? name.trim()
    : `${name.trim() || "document"}.paged`;
  const primaryLabel =
    destination === "library"
      ? strings.t(WORKING_COPY.saveToLibrary)
      : canPick
        ? strings.t(WORKING_COPY.chooseLocation)
        : strings.t(WORKING_COPY.downloadCopy);

  const choose = () => {
    // Not disabled while the picker is up: a disabled button drops focus,
    // and after a cancelled picker focus stays where the person left it.
    if (busy) return;
    if (destination === "library") {
      pending.answer({ kind: "library" });
      return;
    }
    if (!canPick) {
      pending.answer({ kind: "download", name: fileName });
      return;
    }
    setBusy(true);
    setCancelledPicker(false);
    void pickPagedDestination(fileName, strings.t(WORKING_COPY.pagedFile)).then(
      (choice) => {
        setBusy(false);
        if (choice.kind === "picked") {
          pending.answer({
            kind: "file",
            handle: choice.handle,
            futureSaves: future,
          });
        } else if (choice.kind === "cancelled") {
          // 13.11 — a cancelled picker changes nothing, and says so.
          setCancelledPicker(true);
        } else {
          pending.answer({ kind: "download", name: fileName });
        }
      },
    );
  };
  const updateOriginal = () => {
    pending.answer({ kind: "cancelled" });
    void registries.commands.invoke(EXPORT_IDML_COPY);
  };
  const body = first
    ? pending.source
      ? strings.t(WORKING_COPY.bodyImported)
      : strings.t(WORKING_COPY.bodyFirst)
    : strings.t(WORKING_COPY.bodyCopy);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) pending.answer({ kind: "cancelled" });
      }}
    >
      <DialogContent
        data-testid="working-copy-dialog"
        data-working-copy-purpose={pending.purpose}
        className="max-w-md"
        closeButton={false}
        onKeyDown={(e) => {
          // Keys pressed in the question stay in it: no window shortcut
          // acts on the canvas behind it.
          e.stopPropagation();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {first
              ? strings.t(
                  pending.source
                    ? WORKING_COPY.titleFirst
                    : WORKING_COPY.titleNew,
                )
              : strings.t(WORKING_COPY.titleCopy)}
          </DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <div style={columnStyle}>
          <p style={kickerStyle} id={`${id}-dest`}>
            {strings.t(WORKING_COPY.destination)}
          </p>
          <div
            role="radiogroup"
            aria-labelledby={`${id}-dest`}
            style={columnStyle}
          >
            <label style={choiceStyle}>
              <input
                type="radio"
                name={`${id}-destination`}
                data-testid="working-copy-file"
                checked={destination === "file"}
                onChange={() => setDestination("file")}
              />
              <span>
                <strong>{strings.t(WORKING_COPY.pagedFile)}</strong>
                <br />
                <span style={noteStyle}>
                  {strings.t(WORKING_COPY.pagedFileHint)}
                </span>
              </span>
            </label>
            {first && (
              <label style={choiceStyle}>
                <input
                  type="radio"
                  name={`${id}-destination`}
                  data-testid="working-copy-library"
                  checked={destination === "library"}
                  onChange={() => setDestination("library")}
                />
                <span>
                  <strong>{strings.t(WORKING_COPY.library)}</strong>
                  <br />
                  <span style={noteStyle}>
                    {strings.t(WORKING_COPY.libraryHint)}
                  </span>
                </span>
              </label>
            )}
          </div>
          <dl style={factsStyle}>
            <dt style={termStyle}>
              <label htmlFor={`${id}-name`}>
                {strings.t(WORKING_COPY.fileName)}
              </label>
            </dt>
            <dd style={{ ...defStyle, display: "flex" }}>
              <input
                id={`${id}-name`}
                data-testid="working-copy-name"
                style={fieldStyle}
                value={name}
                disabled={destination === "library"}
                onChange={(e) => setName(e.target.value)}
              />
            </dd>
            {pending.source && (
              <>
                <dt style={termStyle}>{strings.t(WORKING_COPY.source)}</dt>
                <dd style={defStyle} data-testid="working-copy-source">
                  {pending.source}
                </dd>
              </>
            )}
          </dl>
          {pending.source && /\.idml$/i.test(pending.source) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="working-copy-update-original"
              style={{ alignSelf: "flex-start" }}
              onClick={updateOriginal}
            >
              {strings.t(WORKING_COPY.updateOriginal)}
              <span style={{ ...noteStyle, marginLeft: 8 }}>
                {strings.t(WORKING_COPY.reviewFirst)}
              </span>
            </Button>
          )}
          {destination === "file" && canPick && (
            <KitCheckbox
              checked={future}
              onChange={(e) => setFuture(e.target.checked)}
              labelProps={{
                style: {
                  display: "flex",
                  gap: 8,
                  fontSize: "var(--dock-text)",
                },
                "data-testid": "working-copy-future",
              }}
            >
              {strings.t(WORKING_COPY.futureSaves)}
            </KitCheckbox>
          )}
          {destination === "file" && !canPick && (
            <p style={noteStyle} data-testid="working-copy-download-only">
              {strings.t(WORKING_COPY.downloadOnly)}
            </p>
          )}
          {cancelledPicker && (
            <p
              role="status"
              style={statusStyle}
              data-testid="working-copy-status"
            >
              {strings.t(WORKING_COPY.noLocation)}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="working-copy-cancel"
            disabled={busy}
            onClick={() => pending.answer({ kind: "cancelled" })}
          >
            {strings.t(WORKING_COPY.cancel)}
          </Button>
          <Button
            type="button"
            data-testid="working-copy-choose"
            data-working-copy-action={
              destination === "library"
                ? "library"
                : canPick
                  ? "pick"
                  : "download"
            }
            aria-disabled={busy}
            onClick={choose}
          >
            {primaryLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
