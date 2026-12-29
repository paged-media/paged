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

// Step 3d / 3h — the canonical file-open command. The header file
// picker and (3h+) the Cmd+K palette both resolve through this
// contribution so there's a single load path.

import { t } from "@paged-media/strings";
import { COMMANDS, DROP, FEEDBACK_ACTIONS, LOAD, REPLACE } from "../messages";
import type { DropIntent } from "../drop-intent";
import { getAiAvailability } from "../../ai/availability";
import { documentRecordOf } from "../document-context";
import {
  createBlankDocument,
  editedWhileLoading,
  loadDocumentFile,
  nameOfFile,
  openFailureKey,
} from "../document-loader";
import { sessionOfFile, showAlreadyOpen } from "../documents/already-open";
import {
  confirmOpen,
  openDocumentIn,
  type OpenOutcome,
  type OpenSinks,
} from "../documents/open-target";
import {
  documentSessionOf,
  documentSessionsOf,
  liveDocumentOf,
} from "../documents/sessions";
import { importReplaceAllowed, setPendingImportSource } from "../import-source";
import { notifyImported } from "../import-hooks";
import { operationFeedbackOf } from "../operation-feedback";
import { pageForPicture, pictureSize } from "../picture-size";
import {
  confirmClose,
  confirmDiscard,
  confirmReplace,
  documentDirty,
  hasUnfinishedContext,
  isReplaceDeclined,
} from "../replace-guard";
import { setCurrentLibraryDocument } from "../library-document";
import { commitOpenedFile, setOpenFileHandle } from "../open-file-handle";
import { setupFromPayload } from "../new-document-presets";
import { applyDocumentSetup } from "./new-document";

export { confirmDiscard };
import type { DocumentHandle } from "@paged-media/client";
import type { ImporterContribution, ImportRequest } from "../../registries";
import type { PagedEditor } from "../paged-editor";
import type { CommandContribution } from "../../registries";

export const PAGED_FILE_OPEN_IDML = "paged.file.openIdml";
export const PAGED_FILE_NEW = "paged.file.new";
export const PAGED_FILE_NEW_FROM_BRIEF = "paged.file.newFromBrief";

/** US Letter in points — InDesign's default new-document size. */
const LETTER_PT: readonly [number, number] = [612, 792];

/**
 * Build the File ▸ New command. Mints a blank single-page document via
 * the engine ([`CanvasClient.newBlankDocument`]) and runs it through the
 * same document-state orchestration as Open, so the menu, palette, and
 * tests all reach one path. Asks first when the open document has
 * unsaved edits (`confirmDiscard`, the one replace guard, ADR 230).
 */
export function buildNewDocumentCommand(options: {
  setStatus: (s: string) => void;
  pushWarning: (w: string) => void;
  defaultSizePt?: readonly [number, number];
}): CommandContribution {
  return {
    id: PAGED_FILE_NEW,
    title: t(COMMANDS.newDocument),
    category: "File",
    handler: async (paged, payload) => {
      const editor = paged as PagedEditor;
      // Editor ADR 1220 — a payload that is a setup (the New document
      // dialog's Create, a script's `{ widthPt, heightPt, pages, … }`)
      // makes that document; none makes the quick blank page.
      const setup = setupFromPayload(payload);
      if (
        !(await confirmOpen(editor.scope, editor.client, {
          action: t(REPLACE.creatingNew),
        }))
      )
        return;
      if (!setup) {
        await mintBlankDocument(
          editor,
          options.defaultSizePt ?? LETTER_PT,
          options,
        );
        return;
      }
      const handle = await mintBlankDocument(
        editor,
        [setup.widthPt, setup.heightPt],
        options,
        // Engine ADR 1307 — facing spreads are the engine's to lay out.
        setup.facingPages === true
          ? { pages: setup.pages, facingPages: true }
          : undefined,
      );
      if (handle) await applyDocumentSetup(editor, handle, setup, options);
    },
  };
}

/**
 * Mint a blank document of a given size, WITHOUT asking to discard.
 *
 * Factored out of the `File ▸ New` handler so a caller that knows there
 * is nothing to discard can reuse the same callback wiring instead of
 * copying it. Exactly one such caller exists: solo mode's boot artboard.
 *
 * WHY THE GUARD MUST NOT BE ON THIS PATH. `confirmDiscard` asks a
 * question, which on a freshly-opened application is a modal asking
 * whether to discard a document that does not exist — and its platform
 * fallback is auto-DISMISSED under Playwright when nothing listens, so
 * the boot document would silently never be created and every plugin
 * menu entry would stay greyed (the SDK gates them on `pageCount > 0`).
 * The two failure modes are a nonsense dialog and an invisible no-op;
 * neither belongs at boot.
 */
export async function mintBlankDocument(
  editor: PagedEditor,
  sizePt: readonly [number, number],
  sinks: {
    setStatus: (s: string) => void;
    pushWarning: (w: string) => void;
  },
  layout?: { pages?: number; facingPages?: boolean },
  options: { replace?: boolean } = {},
): Promise<DocumentHandle | null> {
  const [widthPt, heightPt] = sizePt;
  const { result } = await openDocumentIn(
    editor,
    (target) =>
      createBlankDocument(
        target.client,
        { widthPt, heightPt, ...layout },
        target.callbacks(sinks),
      ),
    options,
  );
  return result;
}

/**
 * Build the file-open command contribution. The `pickFile` thunk
 * is supplied at registration time so the shell stays decoupled
 * from the DOM-level mechanism (file input, drag-drop, palette
 * invocation, OS file dialog) — every entry point hands in its
 * own picker and the loader runs identically afterward.
 */
export function buildOpenIdmlCommand(options: {
  pickFile: () => Promise<File | null>;
  setStatus: (s: string) => void;
  pushWarning: (w: string) => void;
}): CommandContribution {
  return {
    id: PAGED_FILE_OPEN_IDML,
    // "Open…", not "Open IDML…": the picker's accept list is computed from
    // the importer registry, so this door opens every registered format
    // (.idml, .svg, .xlsx, images, .docx, …). Command id keeps the historic
    // name for test/config stability.
    title: t(COMMANDS.open),
    category: "File",
    handler: async (paged) => {
      const file = await options.pickFile();
      if (!file) return;
      await openFile(paged as PagedEditor, file, {
        ...options,
        from: t(COMMANDS.open),
      });
    },
  };
}

/**
 * Open a file the user chose: picked through File ▸ Open…, dropped on the
 * canvas, or handed to the shell's file input. ONE path for all of them,
 * so a drop asks exactly what File ▸ Open asks (F-01: the drop used to
 * replace an edited document without a word).
 *
 * K-2 / S-06 — a registered plugin importer may claim the file type
 * (paged.sheet's .xlsx, paged.pdf's .pdf). The bytes go to the importer,
 * which owns what the file becomes; one that REPLACES the document does
 * so through `host.nativeDocument.open`, whose backend asks the same
 * question there (an importer that adds a frame asks nothing). Every
 * other file replaces the document through the one IDML load path, after
 * the question.
 */
export async function openFile(
  editor: PagedEditor,
  file: File,
  sinks: {
    setStatus: (s: string) => void;
    pushWarning: (w: string) => void;
    /** Where the open was asked for ("Open recent"): the replace question
     *  names it (Direct Layout 13.14). */
    from?: string;
    /** Open it once more though it is open in another tab. */
    again?: boolean;
  },
): Promise<void> {
  if (refusedEmpty(editor, file, FEEDBACK_ACTIONS.open, sinks)) return;
  const head = await headOf(editor, file, FEEDBACK_ACTIONS.open, sinks);
  if (!head) return;
  const nothingOpen = !hasDocument(editor);
  // Open already (editor ADR 1250, decision 9): its tab is shown.
  const open = sinks.again ? null : await sessionOfFile(editor.scope, file);
  if (open) {
    await showAlreadyOpen(editor.scope, open, file.name, () => {
      void openFile(editor, file, { ...sinks, again: true });
    });
    return;
  }
  // UX audit F-03 (ADR 262, amended 2026-12-23): a picture that is opened
  // becomes a document, one page the picture's size with the picture placed
  // on it, beside whatever is open. (Placing it into an open document is
  // File ▸ Place and a drop.)
  if (await openPictureAsDocument(editor, file, sinks, nothingOpen)) {
    await notifyImported(liveDocumentOf(editor).scope, {
      name: file.name,
      via: "picture",
    });
    return;
  }
  const importer = editor.registries.importers.resolve(file.name, file.type);
  if (importer) {
    // The importer builds its document through the doors that address the
    // one on screen: that one stays there until it is done (ADR 1250).
    const release = documentSessionsOf(editor.scope).hold();
    try {
      await openThroughImporter(editor, importer, file, sinks, nothingOpen);
    } finally {
      release();
    }
    return;
  }
  // UXI-FIL-001 — a file the engine would only fail on (a .txt, a
  // truncated or renamed package) is refused before anything is asked or
  // reset: the open document stays as it was, and the reason is visible.
  if (!isPackage(head)) {
    sinks.pushWarning(t(LOAD.notAPackage, { name: file.name }));
    sinks.setStatus(`open failed: ${file.name} is no package`);
    return;
  }
  // The guard sits HERE, not before the picker and not before the
  // importer routing above. Asking before the picker interrupts a
  // gesture the user may abandon anyway, and a plugin importer does
  // not necessarily replace the document — paged.sheet's .xlsx adds
  // a frame. This branch is the one that always replaces.
  if (
    !(await confirmOpen(editor.scope, editor.client, {
      action: t(REPLACE.opening, { name: file.name }),
      documentName: file.name,
      from: sinks.from ?? null,
    }))
  )
    return;
  const opened = await openDocumentFile(editor, file, sinks);
  // Only a load that landed is an import (a failed one said why already).
  if (opened.landed) {
    // A rule's action plays on the document on screen: this one, by then.
    if (documentSessionsOf(editor.scope).multiple())
      await editorOnScreen(editor);
    await notifyImported(opened.scope, { name: file.name, via: "document" });
  }
}

/** {@link openFile}'s half for a file an importer claims. */
async function openThroughImporter(
  editor: PagedEditor,
  importer: ImporterContribution,
  file: File,
  sinks: OpenSinks,
  nothingOpen: boolean,
): Promise<void> {
  const outcome = await runImporter(editor, importer, file, sinks, {
    intent: "open",
  });
  // UX audit F-08: an importer that opened a document builds it with
  // mutations after the open (paged.doc applies its styles, grow rules
  // and the pour), so the engine's flag, which counts every mutation
  // since the load, read "Edited" before the user did anything. The
  // document the importer finished building IS the file the user
  // opened: mark it saved here, once the import has settled. The first
  // real edit after this reads dirty again (`CanvasClient.markSaved`).
  // An edit the user made while the load's tail still ran (the canvas is
  // editable from the first page, ADR 1208) is not the file: then the
  // open marks nothing, and the document reads edited (ADR 1203,
  // amendment 2).
  const opened = liveDocumentOf(editor);
  if (
    outcome === "opened" &&
    !editedWhileLoading(opened.scope, opened.client.openDocument)
  )
    opened.client.markSaved();
  if (outcome === "opened" || outcome === "added") {
    await notifyImported(opened.scope, {
      name: file.name,
      via: "importer",
      importer: importer.title,
    });
  }
  // An importer that only ADDS content (a workbook's range, …) and found
  // nothing open left the canvas empty: give it a document and run it
  // again, told the document is new so it places its content there
  // (F-03, ADR 262). One that opened a document, failed or was declined
  // is done. So is one that found a document after all: another file's
  // load that was still running when this one was chosen landed first,
  // and the content went there (it would be imported twice, the second
  // time into an "Untitled document" of its own).
  if (nothingOpen && outcome === "added" && !hasDocument(editor)) {
    const handle = await mintBlankDocument(editor, LETTER_PT, sinks);
    if (!handle) return;
    await editorWithDocument(editor, handle);
    const placed = await runImporter(editor, importer, file, sinks, {
      newDocument: true,
      intent: "open",
    });
    // The blank document was minted for this file and holds nothing
    // else: what the importer placed in it is the file, not an edit. As
    // for a document an importer opens, the file names it and is its
    // imported source, never where it saves: the first save asks.
    if (placed === "added" || placed === "opened") {
      const made = liveDocumentOf(editor);
      documentRecordOf(made.scope).setSourceName(nameOfFile(file.name));
      commitOpenedFile(made.scope, { file });
      made.client.markSaved();
    }
  }
}

/**
 * Open `file` through the one IDML / `.paged` load path, without asking:
 * the half of Open after its question. Resolves to whether it landed, and
 * where. An embedding host's `load` (docs/composable-editor.md §8.2)
 * replaces the document on screen on purpose (`replace`), whatever else
 * the editor may hold, so it does not ask its user.
 */
export async function openDocumentFile(
  editor: PagedEditor,
  file: File,
  sinks: OpenSinks,
  options: { replace?: boolean } = {},
): Promise<OpenOutcome<void>> {
  return openDocumentIn(
    editor,
    (target) => loadDocumentFile(target.client, file, target.callbacks(sinks)),
    options,
  );
}

/** A picture handed to Place without a picker (UX audit F-03): dropped on
 *  the canvas at a point (ADR 258), opened with nothing open, to fill the
 *  page minted for it (ADR 262), or pasted (ADR 231). One of `at`,
 *  `fillPage` and `centered` is set. */
export interface PlaceDropPayload {
  file: { name: string; bytes: Uint8Array; mimeType: string };
  /** Where it was dropped: the picture's top-left lands there. */
  at?: { clientX: number; clientY: number };
  /** The graphic frame under the pointer that takes the picture (editor
   *  ADR 1205): an empty one is filled, one with a picture has it
   *  replaced. Absent: a new frame where it was dropped, never the
   *  selected frame. */
  into?: { kind: string; id: string };
  /** The frame under the pointer holds a picture, which this one replaces:
   *  Place asks first (Direct Layout 13.09). */
  replaces?: boolean;
  /** The page it fills, edge to edge. */
  fillPage?: { pageId: string; widthPt: number; heightPt: number };
  /** The page it goes on, and where its middle lands, in the page's own
   *  points. */
  centered?: { pageId: string; center: [number, number] };
}

/** The command a dropped picture is placed through. */
export const PLACE_DROPPED_COMMAND = "paged.insert.placeImage";

/** Raster pictures a drop places rather than opens. An SVG stays with its
 *  importer (it opens or is drawn as native paths), as does every other
 *  file. */
const PLACEABLE = /\.(png|jpe?g|gif|webp|bmp|tiff?|psd|psb)$/i;

/** Does a drop of `file` onto an open document mean Place, as it does in
 *  InDesign? */
export function dropPlaces(file: { name: string; type: string }): boolean {
  if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) return false;
  return PLACEABLE.test(file.name) || /^image\//i.test(file.type);
}

/** Route a file dropped at `at` (UX audit F-03): with a document open and
 *  a picture dropped, Place it there; anything else opens as before. */
export async function dropFile(
  editor: PagedEditor,
  file: File,
  at: { clientX: number; clientY: number } | null,
  sinks: {
    setStatus: (s: string) => void;
    pushWarning: (w: string) => void;
  },
): Promise<void> {
  const handle = editor.document.handle;
  if (
    at &&
    handle &&
    handle.pageCount > 0 &&
    dropPlaces(file) &&
    editor.registries.commands.get(PLACE_DROPPED_COMMAND) &&
    (editor.registries.commands.offered?.(PLACE_DROPPED_COMMAND) ?? true)
  ) {
    if (refusedEmpty(editor, file, FEEDBACK_ACTIONS.place, sinks)) return;
    if (!(await headOf(editor, file, FEEDBACK_ACTIONS.place, sinks))) return;
    const payload: PlaceDropPayload = {
      file: {
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        mimeType: file.type,
      },
      at,
    };
    await editor.registries.commands.invoke(PLACE_DROPPED_COMMAND, payload);
    return;
  }
  // The one permission check (editor ADR 1253): a dropped file is opened
  // only where File ▸ Open is offered.
  if (!opensFiles(editor)) {
    sinks.pushWarning(t(DROP.notPermitted));
    return;
  }
  await openFile(editor, file, sinks);
}

/** A file with nothing in it, refused at the door every file comes through:
 *  each importer meets an empty file its own way (an empty workbook, a
 *  decoder's or an archive reader's error), so here it is said once. */
function refusedEmpty(
  editor: PagedEditor,
  file: File,
  action: string,
  sinks: { setStatus: (s: string) => void },
): boolean {
  if (file.size > 0) return false;
  operationFeedbackOf(editor.scope).report({
    action: t(action, { name: file.name }),
    outcome: "invalid-input",
    reason: t(FEEDBACK_ACTIONS.emptyReason),
    document: "unchanged",
    key: openFailureKey(file.name),
    source: "paged.open",
  });
  sinks.setStatus(`open failed: ${file.name} is empty`);
  return true;
}

/** The first bytes of `file`, or null when the platform cannot read it (it
 *  was moved or renamed since it was chosen, a cloud file that is not here,
 *  access that ended), which is reported like any failed open. */
function headOf(
  editor: PagedEditor,
  file: File,
  action: string,
  sinks: { setStatus: (s: string) => void },
): Promise<Uint8Array | null> {
  return file
    .slice(0, 4)
    .arrayBuffer()
    .then(
      (bytes) => new Uint8Array(bytes),
      (err: unknown) => {
        operationFeedbackOf(editor.scope).report({
          action: t(action, { name: file.name }),
          outcome: "recoverable-failure",
          reason: t(FEEDBACK_ACTIONS.unreadableReason),
          document: "unchanged",
          detail: String(err),
          key: openFailureKey(file.name),
          source: "paged.open",
        });
        sinks.setStatus(`open failed: ${file.name} could not be read`);
        return null;
      },
    );
}

/** A ZIP's first bytes: `.paged` and `.idml` are both ZIP packages. */
function isPackage(head: Uint8Array): boolean {
  return (
    head.length === 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    (head[2] === 3 || head[2] === 5) &&
    (head[3] === 4 || head[3] === 6)
  );
}

/**
 * Do what the drop zone said a dropped file would do (editor ADR 1205):
 * the intent it resolved at the drop, after revalidating it. A refusal is
 * reported and changes nothing; a picture is placed where it landed or
 * into the frame under the pointer; anything else opens through File ▸
 * Open's own path, with its replace question (UXI-DND-003).
 */
export async function dropFileAs(
  editor: PagedEditor,
  file: File,
  at: { clientX: number; clientY: number },
  intent: DropIntent,
  sinks: {
    setStatus: (s: string) => void;
    pushWarning: (w: string) => void;
  },
): Promise<void> {
  switch (intent.intent) {
    case "reject":
      sinks.pushWarning(
        intent.reason
          ? t(DROP.refused, { label: intent.label, reason: intent.reason })
          : intent.label,
      );
      return;
    case "place":
    case "place-in-frame":
    case "replace-frame-content": {
      if (!editor.registries.commands.get(PLACE_DROPPED_COMMAND)) {
        sinks.pushWarning(t(DROP.noPlace));
        return;
      }
      if (refusedEmpty(editor, file, FEEDBACK_ACTIONS.place, sinks)) return;
      if (!(await headOf(editor, file, FEEDBACK_ACTIONS.place, sinks))) return;
      const payload: PlaceDropPayload = {
        file: {
          name: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
          mimeType: file.type,
        },
        at,
        ...(intent.frame ? { into: intent.frame } : {}),
        ...(intent.intent === "replace-frame-content"
          ? { replaces: true }
          : {}),
      };
      await editor.registries.commands.invoke(PLACE_DROPPED_COMMAND, payload);
      return;
    }
    case "import":
    case "open":
    case "replace-document":
      if (!opensFiles(editor)) {
        sinks.pushWarning(t(DROP.notPermitted));
        return;
      }
      await openFile(editor, file, sinks);
      return;
  }
}

/** Whether the editor offers File ▸ Open: what a dropped file that opens
 *  or imports asks, as the menus, shortcuts and search do. */
function opensFiles(editor: PagedEditor): boolean {
  return editor.registries.commands.offered?.(PAGED_FILE_OPEN_IDML) ?? true;
}

/** Is a document with pages open? */
/** The engine's open document as the client tracks it; undefined for a
 *  client that does not track it (a host's stand-in). */
function openDocumentOf(
  client: { openDocument?: string | null } | undefined,
): string | null | undefined {
  return client && "openDocument" in client ? client.openDocument : undefined;
}

function hasDocument(editor: PagedEditor): boolean {
  return (editor.document.handle?.pageCount ?? 0) > 0;
}

/** Run `importer` on `file`, the import session parked around it. Says
 *  what came of it: the importer opened a document (`opened`), only added
 *  to whatever is open (`added`), failed, or the user kept the open
 *  document at the replace question (`declined`). */
async function runImporter(
  editor: PagedEditor,
  importer: ImporterContribution,
  file: File,
  sinks: { setStatus: (s: string) => void },
  extra: Pick<ImportRequest, "newDocument" | "intent"> = {},
): Promise<"opened" | "added" | "failed" | "declined"> {
  const { scope } = editor;
  // The document on screen as the import finds it. The revision is absent
  // with none open (and on a host's stand-in for a client).
  const { client } = liveDocumentOf(editor);
  const before = client?.documentRevision ?? null;
  const documentBefore = openDocumentOf(client);
  sinks.setStatus(`importing ${file.name} via ${importer.title}…`);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // U14 — park the file name for the open orchestration: an
    // importer that OPENS a document does so through
    // `nativeDocument.open(bytes)`, which carries no name.
    setPendingImportSource(scope, file.name);
    await importer.import({
      name: file.name,
      bytes,
      mimeType: file.type,
      ...extra,
    });
    // The open orchestration marks the session when the importer replaced
    // (or first opened) the document.
    const opened = importReplaceAllowed(scope);
    // An importer that "opened" without a new document failed to open it
    // (it said why, UXI-FIL-001): the open document is not marked saved,
    // nothing was imported, and the failure stays in Problems (F-02).
    if (
      opened &&
      documentBefore !== undefined &&
      openDocumentOf(liveDocumentOf(editor).client) === documentBefore
    ) {
      sinks.setStatus(`import failed: ${file.name} via ${importer.title}`);
      return "failed";
    }
    sinks.setStatus(`imported ${file.name}`);
    operationFeedbackOf(scope).resolve(openFailureKey(file.name));
    return opened ? "opened" : "added";
  } catch (err) {
    if (isReplaceDeclined(err)) {
      // The user kept the open document at the replace question: an
      // answer, not a failure.
      sinks.setStatus(`kept the open document; ${file.name} not opened`);
      return "declined";
    }
    // The importer's own words are the reason; the error it words, when it
    // names one as the cause, stays behind Details (UXI-ASY-011). Nothing
    // changed only if the engine's revision says so: an importer may fail
    // after it placed something.
    const { message, cause } =
      err instanceof Error ? err : { message: String(err), cause: undefined };
    operationFeedbackOf(scope).report({
      action: t(FEEDBACK_ACTIONS.open, { name: file.name }),
      outcome: "recoverable-failure",
      reason: message || t(FEEDBACK_ACTIONS.openReason),
      document:
        liveDocumentOf(editor).client === client &&
        (before === null || client.isCurrent(before))
          ? "unchanged"
          : "unknown",
      ...(cause === undefined ? {} : { detail: String(cause) }),
      key: openFailureKey(file.name),
      source: "paged.open",
    });
    sinks.setStatus(`import failed: ${file.name} via ${importer.title}`);
    return "failed";
  } finally {
    setPendingImportSource(scope, null);
  }
}

/** How long a just-minted document may take to reach the live editor. */
const LIVE_DOCUMENT_TIMEOUT_MS = 10_000;

/** The live editor once React shows `handle`, a document that has just
 *  opened: its context is what the next command must read. It answers with
 *  what is there after {@link LIVE_DOCUMENT_TIMEOUT_MS}. */
export async function editorWithDocument(
  editor: PagedEditor,
  handle: DocumentHandle,
): Promise<PagedEditor> {
  return editorWhere(
    editor,
    (live) => live.document.handle?.docId === handle.docId,
  );
}

/** The live editor once React shows the document that is active (editor ADR
 *  1250): after a switch, what a running command goes on with. */
export async function editorOnScreen(
  editor: PagedEditor,
): Promise<PagedEditor> {
  return editorWhere(editor, (live) => live.scope === activeScopeOf(live));
}

const activeScopeOf = (editor: PagedEditor) => {
  const sessions = documentSessionsOf(editor.scope);
  return sessions.attached() ? sessions.snapshot().active.scope : editor.scope;
};

async function editorWhere(
  editor: PagedEditor,
  holds: (live: PagedEditor) => boolean,
): Promise<PagedEditor> {
  const deadline = Date.now() + LIVE_DOCUMENT_TIMEOUT_MS;
  for (;;) {
    const live = editor.registries.commands.liveEditor?.() as
      PagedEditor | null | undefined;
    if (!live) return editor;
    if (holds(live) || Date.now() > deadline) return live;
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}

/**
 * Open a picture with nothing open (UX audit F-03, ADR 262): mint one page
 * the picture's size (a point per pixel, as Place sizes a picture at its
 * natural size) and place the picture on it, edge to edge. False when this
 * is no picture, its size cannot be read, or Place is not available; the
 * caller then opens it the ordinary way.
 */
async function openPictureAsDocument(
  editor: PagedEditor,
  file: File,
  sinks: {
    setStatus: (s: string) => void;
    pushWarning: (w: string) => void;
    from?: string;
  },
  nothingOpen: boolean,
): Promise<boolean> {
  if (!dropPlaces(file)) return false;
  if (!editor.registries.commands.get(PLACE_DROPPED_COMMAND)) return false;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const size = await pictureSize(bytes, file.type);
  if (!size) return false;
  // Where one document is open at a time, it is asked about first, as for
  // any file that is opened.
  if (
    !nothingOpen &&
    !(await confirmOpen(editor.scope, editor.client, {
      action: t(REPLACE.opening, { name: file.name }),
      documentName: file.name,
      from: sinks.from ?? null,
    }))
  )
    return true;
  const [widthPt, heightPt] = pageForPicture(size);
  const handle = await mintBlankDocument(editor, [widthPt, heightPt], sinks);
  const pageId = handle?.pageIds[0];
  if (!handle || !pageId) return true; // the mint said why in the status
  // The document is named after the picture, as an opened file is.
  const live = await editorWithDocument(editor, handle);
  live.document.setSourceName(file.name);
  const payload: PlaceDropPayload = {
    file: { name: file.name, bytes, mimeType: file.type },
    fillPage: { pageId, widthPt, heightPt },
  };
  await live.registries.commands.invoke(PLACE_DROPPED_COMMAND, payload);
  return true;
}

/** File ▸ New from a brief… (ADR 221) — opens the AI Assistant panel in
 *  its "New document" view, which mints the blank page and runs Claude.
 *  Offered only while the AI service is not known to be missing (UX
 *  audit F-25, ADR 252): the palette hides it and the menu greys it, as
 *  for any command whose `when` does not hold (ADR 249). */
export function buildNewFromBriefCommand(
  open: () => void,
): CommandContribution {
  return {
    id: PAGED_FILE_NEW_FROM_BRIEF,
    title: t(COMMANDS.newFromBrief),
    category: "File",
    when: () => getAiAvailability() !== "unavailable",
    handler: () => {
      if (getAiAvailability() === "unavailable") return;
      open();
    },
  };
}

/**
 * File ▸ Close (UX audit F-06): the open document goes, after the replace
 * question when it has unsaved edits (ADR 230: Save, Don't save, Cancel),
 * and the document beside it is shown, or the empty canvas. Nothing is
 * written: a closed document's recovery copy goes with it, as a save's does
 * (editor ADR 1204), and the next start does not reopen it. Resolves true
 * when it closed.
 */
export async function closeDocument(editor: PagedEditor): Promise<boolean> {
  if (!hasDocument(editor)) return false;
  const sessions = documentSessionsOf(editor.scope);
  // What was typed and not entered yet, or is still with a plugin, is an
  // edit too: the question is asked with it in the document.
  if (!(await sessions.finish())) return false;
  const name = editor.document.sourceName ?? t(REPLACE.aDocument);
  if (!(await confirmClose(editor, name))) return false;
  const session = documentSessionOf(editor.scope);
  // Where several documents may be open its engine document closes too;
  // the one document of every other editor is replaced by the next load.
  if (session && sessions.attached() && sessions.multiple()) {
    await sessions.drop(session.key);
    return true;
  }
  editor.document.resetForNewDocument();
  editor.document.setHandle(null);
  setCurrentLibraryDocument(editor.scope, null);
  setOpenFileHandle(editor.scope, null);
  editor.selection.setElementSelection([]);
  editor.selection.setElementGeometry([]);
  editor.contentSelection.setContentSelection(null);
  return true;
}

/**
 * Ask about every open document with unsaved work, each on screen while it
 * is asked about (a host that leaves the editor). Resolves false, with the
 * document asked about on screen, when the user keeps one.
 */
export async function confirmLeave(
  editor: Pick<PagedEditor, "scope" | "client">,
  action: string,
): Promise<boolean> {
  const sessions = documentSessionsOf(editor.scope);
  // What was typed and not entered yet, or is still with a plugin, is an
  // edit too (as for a close).
  if (!(await sessions.finish())) return false;
  if (!sessions.attached() || !sessions.multiple())
    return confirmReplace(editor.scope, editor.client, { action });
  for (const session of sessions.snapshot().open) {
    if (documentRecordOf(session.scope).handle() === null) continue;
    const asks =
      hasUnfinishedContext(session.scope) ||
      (await documentDirty(session.scope, session.client));
    if (!asks) continue;
    if (!(await sessions.activate(session.key))) return false;
    if (!(await confirmReplace(session.scope, session.client, { action })))
      return false;
  }
  return true;
}

/**
 * Close the document of the session `key` (its tab's Close). One with
 * unsaved edits is shown first, so the question is asked over the document
 * it is about; Cancel keeps it, on screen. Resolves true when it closed.
 */
export async function closeDocumentTab(
  editor: Pick<PagedEditor, "scope">,
  key: string,
): Promise<boolean> {
  const sessions = documentSessionsOf(editor.scope);
  const session = sessions.byKey(key);
  if (!session) return false;
  const handle = documentRecordOf(session.scope).handle();
  const shown = sessions.snapshot().active;
  if (handle !== null) {
    // What was typed and not entered yet, or is still with a plugin, is an
    // edit too.
    if (session === shown && !(await sessions.finish())) return false;
    const asks =
      hasUnfinishedContext(session.scope) ||
      (await documentDirty(session.scope, session.client));
    if (asks && !(await sessions.activate(key))) return false;
    const name =
      documentRecordOf(session.scope).sourceName() ?? t(REPLACE.aDocument);
    if (asks && !(await confirmClose(session, name))) return false;
  }
  await sessions.drop(key);
  // The document the user was in is the one they come back to.
  if (shown.key !== key) await sessions.activate(shown.key);
  return true;
}
