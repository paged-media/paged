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

// Versions' Storage row (the brief's 15.08): which copy of the open
// document was actually saved, and where. It reads the editor's save state,
// so a save the library did not keep, a download, a recovery copy or a
// target that missed the save never reads as "available offline".

import type { CSSProperties } from "react";

import type { SaveDestination, SaveProblem } from "@paged-media/repository";
import { Icon, useSaveState } from "@paged-media/shell";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { storageOf, type StorageFacts, type StorageKind } from "./storage";

export const STORAGE_WORDS = defineMessages("app.versionsStorage", {
  storage: "Storage",
  device: "This device · Available offline",
  file: "In {name}",
  host: "Handed to the application this editor runs in",
  server: "On the server, in {repo}",
  download: "Download requested: {name}",
  downloadNote: "The browser was asked; no file was written by the editor.",
  saving: "Saving…",
  failed: "Couldn't save",
  failedBecause: "The document was not saved: {reason}.",
  temporary: "Recovery copy in this browser · Not a save",
  unsaved: "Not saved yet",
  libraryMissed: "This browser's library did not keep a version of this save.",
  alsoServer: "Also on the server, in {repo}",
  alsoFile: "Also in {name}",
  notSynced: "Could not write to {target}: {reason}.",
  unsavedEdits: "Unsaved changes",
  savedAt: "Saved at {time}",
  theFile: "the file",
  theHost: "the application",
  theServer: "the server",
  permissionDenied: "permission to write it was not granted",
  fileMissing: "it was moved or deleted",
  writeFailed: "it could not be written",
  exportFailed: "the document could not be written out",
  hostRefused: "the application did not accept it",
  remoteFailed: "the server did not accept it",
  changedOnDisk: "it changed on disk since the editor last read or wrote it",
  unknown: "something went wrong",
});

const W = STORAGE_WORDS;

const ICON: Record<StorageKind, string> = {
  device: "ui-drive",
  file: "ui-doc",
  host: "ui-export",
  server: "ui-web",
  download: "ui-export",
  saving: "ui-clock",
  failed: "ui-warn",
  temporary: "ui-warn",
  unsaved: "ui-doc",
};

function reason(problem: SaveProblem, strings: Strings): string {
  const key: Record<SaveProblem["code"], string> = {
    "permission-denied": W.permissionDenied,
    "file-missing": W.fileMissing,
    "write-failed": W.writeFailed,
    "export-failed": W.exportFailed,
    "host-refused": W.hostRefused,
    "remote-failed": W.remoteFailed,
    "changed-on-disk": W.changedOnDisk,
    unknown: W.unknown,
  };
  return strings.t(key[problem.code]);
}

function targetName(d: SaveDestination | null, strings: Strings): string {
  if (!d) return strings.t(W.theFile);
  switch (d.kind) {
    case "file":
    case "download":
      return d.name;
    case "host":
      return strings.t(W.theHost);
    case "remote":
      return strings.t(W.theServer);
    case "library":
      return strings.t(W.device);
  }
}

/** The row's value: the strongest fact, in words. */
function headline(facts: StorageFacts, strings: Strings): string {
  const first = <K extends SaveDestination["kind"]>(kind: K) =>
    facts.copies.find((d) => d.kind === kind) as
      Extract<SaveDestination, { kind: K }> | undefined;
  switch (facts.kind) {
    case "device":
      return strings.t(W.device);
    case "file":
      return strings.t(W.file, { name: first("file")?.name ?? "" });
    case "host":
      return strings.t(W.host);
    case "server":
      return strings.t(W.server, { repo: first("remote")?.repo ?? "" });
    case "download":
      return strings.t(W.download, { name: first("download")?.name ?? "" });
    case "saving":
      return strings.t(W.saving);
    case "failed":
      return strings.t(W.failed);
    case "temporary":
      return strings.t(W.temporary);
    case "unsaved":
      return strings.t(W.unsaved);
  }
}

/** The lines under the value: what else holds the bytes, what did not. */
function details(facts: StorageFacts, strings: Strings): string[] {
  const out: string[] = [];
  if (facts.kind === "failed" && facts.failure)
    out.push(
      strings.t(W.failedBecause, { reason: reason(facts.failure, strings) }),
    );
  if (facts.libraryMissed) out.push(strings.t(W.libraryMissed));
  if (facts.kind === "download") out.push(strings.t(W.downloadNote));
  if (facts.kind === "device")
    for (const d of facts.copies) {
      if (d.kind === "remote")
        out.push(strings.t(W.alsoServer, { repo: d.repo }));
      if (d.kind === "file") out.push(strings.t(W.alsoFile, { name: d.name }));
    }
  if (facts.unsynced)
    out.push(
      strings.t(W.notSynced, {
        target: targetName(facts.unsynced.target, strings),
        reason: reason(facts.unsynced, strings),
      }),
    );
  if (facts.dirty) out.push(strings.t(W.unsavedEdits));
  return out;
}

/** The Storage row of the open document. */
export function StorageRow({ inLibrary }: { inLibrary: boolean }) {
  const strings = useStrings();
  const state = useSaveState();
  const facts = storageOf(state, inLibrary);
  const lines = details(facts, strings);
  const warn =
    facts.kind === "failed" ||
    facts.kind === "temporary" ||
    facts.libraryMissed ||
    facts.unsynced !== null;
  return (
    <div
      data-library-storage={facts.kind}
      data-library-storage-missed={facts.libraryMissed ? "" : undefined}
      style={rowStyle}
    >
      <Icon
        name={ICON[facts.kind]}
        size={15}
        style={{ color: "var(--pg-muted-fg)", flexShrink: 0, marginTop: 1 }}
      />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{ display: "flex", gap: 8, justifyContent: "space-between" }}
        >
          <span style={{ color: "var(--pg-muted-fg)" }}>
            {strings.t(W.storage)}
          </span>
          <span
            data-library-storage-value
            style={{
              textAlign: "right",
              color: warn ? "var(--status-warn)" : "var(--pg-fg)",
            }}
          >
            {headline(facts, strings)}
          </span>
        </div>
        {facts.savedAt !== null && (
          <div data-library-storage-time style={mutedStyle}>
            {strings.t(W.savedAt, {
              time: new Date(facts.savedAt).toLocaleTimeString(strings.locale, {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </div>
        )}
        {lines.map((line) => (
          <div key={line} data-library-storage-line style={mutedStyle}>
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

const rowStyle: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "flex-start",
  padding: "6px 0",
};

const mutedStyle: CSSProperties = {
  color: "var(--pg-muted-fg)",
  fontSize: 11,
  marginTop: 2,
};
