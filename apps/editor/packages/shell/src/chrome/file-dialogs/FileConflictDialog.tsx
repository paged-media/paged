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

// Couldn't update file (Direct Layout 13.12). The file the document saves
// to did not take the bytes. Nothing was downloaded behind the person's
// back and the document stays edited; this says where the work is (the
// library's revision, the revision the file still holds, a download when
// one was asked for, and the edits the file does not hold) and offers the
// app's doors: Retry access asks the file for access again, Save a copy
// writes a new file and keeps the original as it is, and Replace file
// (when the file changed on disk) writes over the other changes. The
// failure stays in Activity (the save reports it there) after this closes.

import { useState, useSyncExternalStore } from "react";
import type { SaveFailureCode } from "@paged-media/repository";
import { useStrings } from "@paged-media/strings";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEditorScope, type EditorScope } from "../../state/editor-scope";
import {
  closeFileConflict,
  currentFileConflict,
  saveDoorsOf,
  subscribeSaveDialogs,
  type FileConflict,
} from "../../state/save-dialogs";
import { FILE_CONFLICT } from "./messages";
import {
  columnStyle,
  defStyle,
  factsStyle,
  kickerStyle,
  noteStyle,
  termStyle,
} from "./styles";

const LEAD: Partial<Record<SaveFailureCode, keyof typeof FILE_CONFLICT>> = {
  "permission-denied": "permissionDenied",
  "file-missing": "fileMissing",
  "changed-on-disk": "changedOnDisk",
};

export function FileConflictDialog() {
  const scope = useEditorScope();
  const subscribe = (l: () => void) => subscribeSaveDialogs(scope, l);
  const read = () => currentFileConflict(scope);
  const conflict = useSyncExternalStore(subscribe, read, read);
  return conflict ? (
    <ConflictQuestion scope={scope} conflict={conflict} />
  ) : null;
}

function ConflictQuestion({
  scope,
  conflict,
}: {
  scope: EditorScope;
  conflict: FileConflict;
}) {
  const strings = useStrings();
  const [busy, setBusy] = useState(false);
  const [doors] = useState(() => saveDoorsOf(scope));
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(strings.locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
  const changed = conflict.code === "changed-on-disk";
  const copy = `${conflict.file.name.replace(/\.paged$/i, "")}-copy.paged`;
  const run = (door: (() => Promise<void>) | undefined) => {
    if (!door || busy) return;
    setBusy(true);
    closeFileConflict(scope);
    void door().catch(() => undefined);
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) closeFileConflict(scope);
      }}
    >
      <DialogContent
        role="alertdialog"
        data-testid="file-conflict-dialog"
        data-file-conflict={conflict.code}
        className="max-w-md"
        closeButton={false}
        onOpenAutoFocus={(e) => {
          // Save a copy is the choice that loses nothing whatever the
          // file's state: it starts with focus.
          const target = (
            e.currentTarget as HTMLElement
          ).querySelector<HTMLElement>('[data-testid="file-conflict-copy"]');
          if (target) {
            e.preventDefault();
            target.focus();
          }
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {strings.t(
              changed ? FILE_CONFLICT.titleChanged : FILE_CONFLICT.title,
            )}
          </DialogTitle>
          <DialogDescription data-testid="file-conflict-lead">
            {strings.t(FILE_CONFLICT[LEAD[conflict.code] ?? "writeFailed"])}
          </DialogDescription>
        </DialogHeader>
        <div style={columnStyle}>
          <p style={kickerStyle}>{strings.t(FILE_CONFLICT.where)}</p>
          <dl style={factsStyle}>
            <dt style={termStyle}>{strings.t(FILE_CONFLICT.library)}</dt>
            <dd style={defStyle} data-testid="file-conflict-library">
              {conflict.library === null
                ? strings.t(FILE_CONFLICT.notInLibrary)
                : conflict.library.revision === null
                  ? strings.t(FILE_CONFLICT.libraryUndated, {
                      time: time(conflict.library.at),
                    })
                  : strings.t(FILE_CONFLICT.libraryRevision, {
                      revision: String(conflict.library.revision),
                      time: time(conflict.library.at),
                    })}
            </dd>
            <dt style={termStyle}>
              {strings.t(FILE_CONFLICT.original)}
              <br />
              <span style={noteStyle}>{conflict.file.name}</span>
            </dt>
            <dd style={defStyle} data-testid="file-conflict-file">
              {conflict.file.revision === null ||
              conflict.file.writtenAt === null
                ? strings.t(FILE_CONFLICT.originalUnwritten)
                : strings.t(FILE_CONFLICT.originalRevision, {
                    revision: String(conflict.file.revision),
                    time: time(conflict.file.writtenAt),
                  })}
            </dd>
            {conflict.download && (
              <>
                <dt style={termStyle}>{strings.t(FILE_CONFLICT.download)}</dt>
                <dd style={defStyle} data-testid="file-conflict-download">
                  {strings.t(FILE_CONFLICT.downloadFacts, {
                    name: conflict.download.name,
                    time: time(conflict.download.at),
                  })}
                </dd>
              </>
            )}
            {conflict.unwritten !== null && (
              <>
                <dt style={termStyle}>{strings.t(FILE_CONFLICT.unwritten)}</dt>
                <dd style={defStyle} data-testid="file-conflict-unwritten">
                  {strings.t(FILE_CONFLICT.unwrittenCount, {
                    count: conflict.unwritten,
                  })}
                </dd>
              </>
            )}
          </dl>
          <p style={kickerStyle}>{strings.t(FILE_CONFLICT.saveElsewhere)}</p>
          <dl style={factsStyle}>
            <dt style={termStyle}>{strings.t(FILE_CONFLICT.copyName)}</dt>
            <dd style={defStyle} data-testid="file-conflict-copy-name">
              {copy}
            </dd>
          </dl>
          <p style={noteStyle}>
            {strings.t(
              changed ? FILE_CONFLICT.noteChanged : FILE_CONFLICT.note,
            )}
          </p>
          {conflict.detail && (
            <details style={noteStyle}>
              <summary>{strings.t(FILE_CONFLICT.details)}</summary>
              <code
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--dock-text-2)",
                }}
              >
                {conflict.detail}
              </code>
            </details>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            data-testid="file-conflict-close"
            onClick={() => closeFileConflict(scope)}
          >
            {strings.t(FILE_CONFLICT.close)}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="file-conflict-copy"
            disabled={!doors}
            onClick={() => run(doors?.saveCopy)}
          >
            {strings.t(FILE_CONFLICT.saveCopy)}
          </Button>
          <Button
            type="button"
            data-testid={
              changed ? "file-conflict-overwrite" : "file-conflict-retry"
            }
            disabled={!doors}
            onClick={() => run(changed ? doors?.overwrite : doors?.retry)}
          >
            {strings.t(changed ? FILE_CONFLICT.overwrite : FILE_CONFLICT.retry)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
