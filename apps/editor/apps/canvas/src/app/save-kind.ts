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

// The save of an application's own document (editor ADR 1266): its module
// writes the bytes in the document's format, and they go where every save
// goes (`deliver`, save-paged.ts). In order:
//
//   1. what is being typed goes into the document; when it cannot, nothing
//      is saved and the person goes on typing;
//   2. a document with no file, Save as and Save a copy ask where, and in
//      which format;
//   3. the module writes the bytes. What the format cannot hold is said
//      before anything is written, once for a file;
//   4. the file, the host or a download takes them. Only then is the
//      document saved, and only the revision the bytes hold: an edit made
//      meanwhile is still unsaved.
//
// Another document can take this one's place meanwhile (a host's load asks
// nobody; New and Open wait for the save). Then nothing is written: the
// module holds the other document, and the file to write is the other's.

import {
  askKindLosses,
  askKindName,
  canChooseSaveLocation,
  changedSince,
  documentInPlace,
  documentSessionOf,
  documentSessionsOf,
  documentTitleOf,
  finishKindEdit,
  formatOfFile,
  getOpenFileHandle,
  holdsItsDocument,
  kindDocumentOf,
  kindDocumentSaved,
  noteDownloadRequested,
  operationFeedbackOf,
  pickFileDestination,
  saveFormats,
  saveTargetOf,
  writeToChosenFile,
  type KindDestination,
  type KindDocument,
  type KindSavePurpose,
} from "@paged-media/shell";
import type { SaveStateStore } from "@paged-media/repository";
import { defineMessages, t } from "@paged-media/strings";
import type { DocumentFormat } from "@paged-media/plugin-api";

import { prepareDocument } from "./prepare-document";
import {
  browserDownload,
  deliver,
  detailOf,
  reportCancelled,
  reportOf,
  reportReplaced,
  type Chosen,
  type SavePagedContext,
} from "./save-paged";

const M = defineMessages("app.saveKind", {
  save: "save",
  saveCopy: "save a copy",
  copySaved: "Saved a copy as {name}",
  copyDownload: "Download started: {name}",
  partsKept: "the format would have left parts of the document out",
});

/** The document's name without its type: its file's, else the title the
 *  chip shows. */
const titleOf = (ctx: SavePagedContext, doc: KindDocument): string =>
  doc.name?.replace(/\.[^.]+$/, "") || documentTitleOf(null, ctx.sourceName);

const action = (purpose: KindSavePurpose) =>
  t(purpose === "copy" ? M.saveCopy : M.save);

/** Ask where the document goes, in one of its formats. */
async function askWhere(
  ctx: SavePagedContext,
  doc: KindDocument,
  purpose: KindSavePurpose,
  format: DocumentFormat,
): Promise<KindDestination | null> {
  const title = titleOf(ctx, doc);
  const baseName = purpose === "copy" ? `${title}-copy` : title;
  // A first save keeps to the document's own format: another one is asked
  // for by name, with Save as.
  const formats =
    purpose === "save"
      ? [format]
      : [format, ...saveFormats(doc.kind).filter((f) => f.id !== format.id)];
  // What a host stores gets a name here, and no file on this computer.
  const stored = ctx.hostSave !== undefined && purpose !== "copy";
  if (!stored && canChooseSaveLocation()) {
    const choice = await pickFileDestination(
      `${baseName}${format.extensions[0]}`,
      ...formats.map((f) => ({
        description: f.label,
        mimeType: f.mimeType,
        extension: f.extensions[0]!,
      })),
    );
    if (choice.kind === "cancelled") return null;
    if (choice.kind === "picked") {
      const { handle } = choice;
      return {
        handle,
        fileName: handle.name,
        // The extension the person left on the name is the format.
        format: formatOfFile(doc.kind, handle.name, "save") ?? format,
      };
    }
  }
  return askKindName(ctx.scope, { purpose, baseName, formats, format });
}

interface Target {
  readonly format: DocumentFormat;
  readonly fileName: string;
  /** Null: the document's own file, or the host. */
  readonly chosen: Extract<Chosen, { kind: "file" | "download" }> | null;
}

/** Where this save goes; null: the person called it off. */
async function targetOf(
  ctx: SavePagedContext,
  doc: KindDocument,
  purpose: KindSavePurpose,
  format: DocumentFormat,
): Promise<Target | null> {
  const own = `${titleOf(ctx, doc)}${format.extensions[0]}`;
  if (purpose === "save" && format.id === doc.format.id) {
    if (ctx.hostSave) return { format, fileName: own, chosen: null };
    const where = saveTargetOf(ctx.scope).kind;
    if (where === "file")
      return {
        format,
        fileName: getOpenFileHandle(ctx.scope)!.name,
        chosen: null,
      };
    if (where === "download")
      return { format, fileName: own, chosen: { kind: "download", name: own } };
  }
  const asked = await askWhere(ctx, doc, purpose, format);
  if (!asked) return null;
  return {
    format: asked.format,
    fileName: asked.fileName,
    chosen: asked.handle
      ? { kind: "file", handle: asked.handle, commit: purpose !== "copy" }
      : { kind: "download", name: asked.fileName },
  };
}

/** Save an application's open document; resolves once every step has
 *  reported. A save that was called off stores nothing and says so. */
export async function saveKindDocument(
  ctx: SavePagedContext,
  doc: KindDocument,
  purpose: KindSavePurpose,
): Promise<void> {
  const { scope, client } = ctx;
  const { kind } = doc;
  const here = documentInPlace(scope);
  if (!(await finishKindEdit(scope, action(purpose)))) return;
  let asking: KindSavePurpose = purpose;
  if (!holdsItsDocument(kind)) {
    // The pages are the engine's: the other modules' work goes in first.
    const prepared = await prepareDocument(
      scope,
      ctx.willSave,
      purpose === "copy" ? "copy" : ctx.hostSave ? "host" : "save",
    );
    if (prepared === "keep") return;
    // Without that work it is a copy: this document stays unsaved.
    if (prepared === "proceed") asking = "copy";
  }
  const saving = asking !== "copy";
  const now = ctx.now ?? Date.now;
  let format = doc.format;
  for (;;) {
    const target = await targetOf(ctx, doc, asking, format);
    if (!target) {
      reportCancelled(scope, action(purpose));
      return;
    }
    if (!here()) return reportReplaced(scope, action(purpose));
    ({ format } = target);
    // Read before the bytes are: an edit that lands while they are written
    // is not in them, and stays unsaved.
    const mark = client.editMark;
    const revision = kind.revision?.() ?? client.editsSinceOpen ?? 0;
    const report = reportOf(scope, here);
    if (saving) report.dispatch({ type: "save-started", at: now(), revision });
    let written: Awaited<ReturnType<typeof kind.serialize>>;
    try {
      written = await kind.serialize(format.id);
    } catch (err) {
      if (saving)
        report.dispatch({
          type: "save-failed",
          code: "export-failed",
          detail: detailOf(err),
          at: now(),
        });
      throw err;
    }
    if (!here()) return reportReplaced(scope, action(purpose));
    const accepted =
      format.id === doc.format.id
        ? (kindDocumentOf(scope)?.accepted ?? [])
        : [];
    const lost = written.losses.filter((l) => !accepted.includes(l));
    if (lost.length > 0) {
      const answer = await askKindLosses(scope, {
        fileName: target.fileName,
        format,
        losses: lost,
      });
      if (!here()) return reportReplaced(scope, action(purpose));
      if (answer !== "write") {
        if (saving) report.dispatch({ type: "save-canceled" });
        if (answer === "other-format") {
          asking = saving ? "save-as" : "copy";
          continue;
        }
        reportCancelled(scope, action(purpose), t(M.partsKept));
        return;
      }
    }
    if (!saving) {
      await writeCopy(ctx, target, written.bytes, now);
      return;
    }
    const saved = () => {
      if (!here()) return;
      kindDocumentSaved(scope, doc.key, {
        revision: holdsItsDocument(kind) ? revision : 0,
        format,
        accepted: [...accepted, ...lost],
        ...(target.chosen ? { name: target.fileName } : {}),
      });
      if (!holdsItsDocument(kind)) client.markSaved(mark);
      const dirty = holdsItsDocument(kind)
        ? kind.revision!() !== revision
        : changedSince(scope, client, mark);
      report.dispatch({ type: "dirty", dirty });
    };
    if (ctx.hostSave) {
      await hostTakes(ctx, {
        report,
        target,
        bytes: written.bytes,
        revision,
        saved,
      });
      return;
    }
    await deliver(ctx, report, now, {
      bytes: written.bytes,
      fileName: target.fileName,
      mimeType: format.mimeType,
      revision,
      chosen: target.chosen,
      saved,
    });
    return;
  }
}

/** The embedding host stores the file itself (concept §8.3). */
async function hostTakes(
  ctx: SavePagedContext,
  {
    report,
    target,
    bytes,
    revision,
    saved,
  }: {
    report: SaveStateStore;
    target: Target;
    bytes: Uint8Array;
    revision: number;
    saved(): void;
  },
): Promise<void> {
  const { scope } = ctx;
  const now = ctx.now ?? Date.now;
  const { format } = target;
  const host = { kind: "host" } as const;
  report.dispatch({ type: "sync-started", target: host });
  try {
    const document = documentSessionsOf(scope).multiple()
      ? documentSessionOf(scope)?.key
      : undefined;
    await ctx.hostSave!({
      bytes,
      name: target.fileName.slice(0, -format.extensions[0]!.length),
      revision,
      format: {
        id: format.id,
        extension: format.extensions[0]!,
        mimeType: format.mimeType,
      },
      ...(document !== undefined ? { document } : {}),
    });
  } catch (err) {
    report.dispatch({
      type: "sync-failed",
      target: host,
      code: "host-refused",
      detail: detailOf(err),
      at: now(),
    });
    report.dispatch({ type: "save-finished", at: now() });
    throw err;
  }
  report.dispatch({ type: "stored", destination: host });
  saved();
  report.dispatch({ type: "save-finished", at: now() });
}

/** A copy beside the document, whose file and state stay as they were. */
async function writeCopy(
  ctx: SavePagedContext,
  { chosen, fileName, format }: Target,
  bytes: Uint8Array,
  now: () => number,
): Promise<void> {
  const { scope } = ctx;
  const said = (title: string) =>
    operationFeedbackOf(scope).report({
      action: t(M.saveCopy),
      outcome: "success",
      title,
      source: "paged.save",
      prominent: true,
    });
  if (chosen?.kind !== "file") {
    (ctx.download ?? browserDownload)(bytes, fileName, format.mimeType);
    noteDownloadRequested(scope, fileName, now());
    said(t(M.copyDownload, { name: fileName }));
    return;
  }
  const written = await writeToChosenFile(
    scope,
    chosen.handle,
    bytes,
    format.mimeType,
    { commit: false },
  );
  if (written.kind !== "written")
    throw new Error(
      `${written.kind === "failed" ? written.code : "no-target"}: the copy was not written`,
    );
  said(t(M.copySaved, { name: written.name }));
}
