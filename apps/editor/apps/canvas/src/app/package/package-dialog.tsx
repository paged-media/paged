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

// File ▸ Package… (Direct Layout 13.22; ADR 1248 DL-D5): the package of
// the open document in a folder the user picks. The dialog reads what the
// package will hold before anything is written (the engine's package plan,
// engine ADR 1392): the document's two files, the linked artwork collected
// of all, the fonts and the faces whose licence keeps them out, and the
// file list by folder. A link the document
// has no bytes for is missing: it is relinked first (Relink…, or Find in a
// folder…, which matches the files of a folder by name), since the browser
// cannot read a file the user has not given it. Create package… asks for a
// new or empty folder and writes the files there (`package-files.ts`).

import { useEffect, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import type {
  CanvasClient,
  LinkSummary,
  PackageContents,
} from "@paged-media/client";
import {
  canChooseFolder,
  commandNeeds,
  createValueStore,
  folderIsEmpty,
  ModalDialog,
  ModalDialogTitle,
  operationFeedbackOf,
  pickFolder,
  readFolderFile,
  scoped,
  scopeOf,
  useCanvasClient,
  useCollection,
  useDocument,
  useEditorScope,
  useEscapeHandler,
  useOptionalPaged,
  useScoped,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { RELINK_ACCEPT, relinkToFile } from "../../document/relink";
import { pickFiles } from "../../document/shell-file-picker";
import { collectPackage, linkFilesIn, writePackage } from "./package-files";

const M = defineMessages("app.packageDialog", {
  command: "Package…",
  title: "Package for handoff",
  intro:
    "Collects the document, the files its pictures link to and its fonts into a folder you choose.",
  contents: "Contents",
  document: "Working document · {files}",
  links: "Linked artwork · {found} of {total}",
  noLinks: "Linked artwork · none",
  fonts:
    "Fonts · {copied} of {count, plural, one {# family} other {# families}}",
  rights: "Fonts · Review rights",
  restricted: "{face}: its licence restricts copying. It is not collected.",
  fontMissing:
    "{family}: this editor holds no face of it. It is not collected.",
  missing: "{file} is missing. Relink it before collecting files.",
  relink: "Relink…",
  findInFolder: "Find missing files in a folder…",
  found:
    "{count, plural, one {# file relinked} other {# files relinked}} from {folder}.",
  notFound: "None of the missing files is in {folder}.",
  fileList: "File list · By folder",
  collecting: "Reading what the package holds…",
  noFolders:
    "This browser cannot write to a folder you choose, so it cannot make a package. Use a browser that can, or the paged command line (paged package).",
  notEmpty:
    "{folder} is not empty: a package goes into a new folder. Choose an empty one.",
  failed: "The package was not written: {reason}",
  close: "Close",
  create: "Create package…",
  action: "Package the document",
  written:
    "{count, plural, one {# file} other {# files}} written to the folder {folder}.",
});

/** Opens the dialog (File ▸ Package…). */
export const PACKAGE_COMMAND = "paged.file.package";

const OPEN = scoped("packageDialog", () => createValueStore(false));

/** Show `scope`'s Package dialog. */
export function openPackage(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

export function buildPackageCommands(): CommandContribution[] {
  return [
    {
      id: PACKAGE_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "File",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: (paged) => openPackage(scopeOf(paged)),
    },
  ];
}

export function PackageDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? <Package onClose={() => store.set(false)} /> : null;
}

type Phase =
  | { kind: "collecting" }
  | { kind: "ready" }
  | { kind: "writing" }
  | { kind: "note"; text: string };

/** The document's name, the package's files are named after. */
function baseName(source: string | null): string {
  return (source ?? "document").replace(/\.[a-z0-9]+$/i, "") || "document";
}

function Package({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const paged = useOptionalPaged();
  const { sourceName } = useDocument();
  const linkRows = useCollection<LinkSummary>("links");
  const [contents, setContents] = useState<PackageContents | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "collecting" });
  const [round, setRound] = useState(0);
  const folders = canChooseFolder();
  const name = baseName(sourceName);

  useEscapeHandler({
    id: "paged.package",
    tier: "modal",
    isActive: () => phase.kind !== "writing",
    resolve: () => onClose(),
  });

  // What the package holds, read again after each relink.
  useEffect(() => {
    let live = true;
    void collectPackage(client as CanvasClient, name).then(
      (c) => {
        if (!live) return;
        setContents(c);
        setPhase((p) => (p.kind === "collecting" ? { kind: "ready" } : p));
      },
      (err: unknown) => {
        if (!live) return;
        setPhase({
          kind: "note",
          text: strings.t(M.failed, {
            reason: err instanceof Error ? err.message : String(err),
          }),
        });
      },
    );
    return () => {
      live = false;
    };
  }, [client, name, round, strings]);

  const links = contents?.report.links ?? [];
  const missing = links.filter((l) => l.status === "missing");
  // The frames that show a missing file: what a relink rewrites.
  const framesOf = (uri: string) =>
    (linkRows ?? []).filter((r) => r.uri === uri).map((r) => r.hostSelfId);

  const again = () => {
    setPhase({ kind: "collecting" });
    setRound((r) => r + 1);
  };

  // One file picked for a missing file: every frame that showed it takes
  // it (Relink, engine ADR 1308: one undo step each).
  const relinkOne = async (uri: string) => {
    if (!paged) return;
    const [file] = await pickFiles({ accept: RELINK_ACCEPT });
    if (!file) return;
    for (const frame of framesOf(uri)) await relinkToFile(paged, frame, file);
    again();
  };

  const findInFolder = async () => {
    if (!paged) return;
    const choice = await pickFolder("read", "paged-links");
    if (choice.kind !== "picked") return;
    const lookup = await linkFilesIn(choice.folder);
    let count = 0;
    for (const link of missing) {
      const file = lookup(link.sourceUri);
      if (!file) continue;
      const bytes = await readFolderFile(file);
      for (const frame of framesOf(link.sourceUri))
        if (
          await relinkToFile(paged, frame, {
            name: file.name,
            bytes,
            mimeType: "",
          })
        )
          count += 1;
    }
    setPhase({
      kind: "note",
      text:
        count > 0
          ? strings.t(M.found, { count, folder: choice.folder.name })
          : strings.t(M.notFound, { folder: choice.folder.name }),
    });
    if (count > 0) setRound((r) => r + 1);
  };

  const create = async () => {
    if (!contents) return;
    const choice = await pickFolder("readwrite", "paged-package");
    if (choice.kind !== "picked") return;
    if (!(await folderIsEmpty(choice.folder))) {
      setPhase({
        kind: "note",
        text: strings.t(M.notEmpty, { folder: choice.folder.name }),
      });
      return;
    }
    setPhase({ kind: "writing" });
    await writePackage(choice.folder, contents).then(
      (count) => {
        onClose();
        operationFeedbackOf(scope).report({
          action: strings.t(M.action),
          outcome: "success",
          title: strings.t(M.written, {
            count,
            folder: choice.folder.name,
          }),
          key: "paged.package",
          source: "paged.package",
        });
      },
      (err: unknown) =>
        setPhase({
          kind: "note",
          text: strings.t(M.failed, {
            reason: err instanceof Error ? err.message : String(err),
          }),
        }),
    );
  };

  const fonts = contents?.report.fonts ?? [];
  const collected = links.filter((l) => l.status !== "missing");
  const restricted = fonts.flatMap((f) =>
    f.files
      .filter((x) => !x.copied)
      .map((x) => `${f.family}${x.style ? ` ${x.style}` : ""}`),
  );
  const fontsMissing = fonts.filter((f) => f.status === "missing");
  const copiedFamilies = fonts.filter((f) => f.status === "copied").length;
  const files = contents?.files ?? [];
  const ready =
    folders &&
    contents !== null &&
    missing.length === 0 &&
    phase.kind !== "writing" &&
    phase.kind !== "collecting";

  return (
    <ModalDialog
      onClose={onClose}
      data-package-dialog=""
      data-package-phase={phase.kind}
      style={dialogStyle}
    >
      <ModalDialogTitle id="package-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <p style={mutedStyle}>{strings.t(M.intro)}</p>
      {!folders && (
        <p role="alert" data-package-no-folders="" style={noteStyle}>
          {strings.t(M.noFolders)}
        </p>
      )}
      {contents === null ? (
        <p role="status" style={mutedStyle}>
          {strings.t(M.collecting)}
        </p>
      ) : (
        <>
          <h3 style={headStyle}>{strings.t(M.contents)}</h3>
          <ul style={listStyle} data-package-contents="">
            <li data-package-row="document">
              {strings.t(M.document, {
                files: [contents.report.document, contents.report.paged]
                  .filter(Boolean)
                  .join(", "),
              })}
            </li>
            <li data-package-row="links">
              {links.length === 0
                ? strings.t(M.noLinks)
                : strings.t(M.links, {
                    found: collected.length,
                    total: links.length,
                  })}
            </li>
            <li data-package-row="fonts">
              {restricted.length > 0 || fontsMissing.length > 0
                ? strings.t(M.rights)
                : strings.t(M.fonts, {
                    copied: copiedFamilies,
                    count: fonts.length,
                  })}
            </li>
          </ul>
          {missing.map((l) => (
            <p
              key={l.sourceUri}
              data-package-missing={l.fileName}
              style={noteStyle}
            >
              {strings.t(M.missing, { file: l.fileName })}{" "}
              <button
                type="button"
                data-package-relink={l.fileName}
                onClick={() => void relinkOne(l.sourceUri)}
                style={linkButtonStyle}
              >
                {strings.t(M.relink)}
              </button>
            </p>
          ))}
          {missing.length > 0 && folders && (
            <button
              type="button"
              data-package-find=""
              onClick={() => void findInFolder()}
              style={secondaryStyle}
            >
              {strings.t(M.findInFolder)}
            </button>
          )}
          {restricted.map((face) => (
            <p key={face} data-package-restricted={face} style={mutedStyle}>
              {strings.t(M.restricted, { face })}
            </p>
          ))}
          {fontsMissing.map((f) => (
            <p
              key={f.family}
              data-package-font-missing={f.family}
              style={mutedStyle}
            >
              {strings.t(M.fontMissing, { family: f.family })}
            </p>
          ))}
          <details style={{ marginTop: 10 }}>
            <summary style={headStyle}>{strings.t(M.fileList)}</summary>
            <ul style={fileListStyle} data-package-files="">
              {files.map((f) => (
                <li key={f.path} data-package-file={f.path}>
                  {f.path}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {phase.kind === "note" && (
        <p role="status" data-package-note="" style={noteStyle}>
          {phase.text}
        </p>
      )}
      <div style={footerStyle}>
        <button
          type="button"
          data-package-close=""
          onClick={onClose}
          disabled={phase.kind === "writing"}
          style={secondaryStyle}
        >
          {strings.t(M.close)}
        </button>
        <button
          type="button"
          data-package-create=""
          disabled={!ready}
          onClick={() => void create()}
          style={primaryStyle}
        >
          {strings.t(M.create)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  font: "13px/1.5 var(--font-sans)",
  width: "min(480px, 92vw)",
  maxHeight: "86vh",
  overflow: "auto",
  padding: 20,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
};
const titleStyle: CSSProperties = { margin: "0 0 6px", fontSize: 15 };
const headStyle: CSSProperties = {
  margin: "10px 0 4px",
  fontSize: 12,
  fontWeight: 600,
};
const mutedStyle: CSSProperties = { margin: "0 0 8px", color: color.mutedFg };
const noteStyle: CSSProperties = { margin: "0 0 8px", color: color.fg };
const listStyle: CSSProperties = {
  margin: "0 0 8px",
  paddingLeft: 18,
  fontVariantNumeric: "tabular-nums",
};
const fileListStyle: CSSProperties = {
  margin: "4px 0 0",
  paddingLeft: 18,
  font: "12px/1.5 var(--font-mono)",
};
const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 14,
};
const secondaryStyle: CSSProperties = {
  padding: "6px 12px",
  borderRadius: radius.md,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  font: "inherit",
  cursor: "pointer",
};
const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: color.primary,
  color: color.primaryFg,
};
const linkButtonStyle: CSSProperties = {
  ...secondaryStyle,
  padding: "2px 8px",
};
