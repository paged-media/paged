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

// New, Open and Close in an application whose documents are its own (editor
// ADR 1266). The doors of every editor (file-commands.ts) ask here first;
// "paged" says this editor, or this file, is theirs.

import type { DocumentKindContribution } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import type { ToolId } from "../../registries/tool";
import { REPLACE } from "../messages";
import {
  askingForDocument,
  formatOfFile,
  holdsItsDocument,
  keepsKindFiles,
  kindDocumentOf,
  openExtensions,
  openKindDocument,
  whenDocumentKind,
} from "../documents/document-kind";
import { confirmOpen, type OpenSinks } from "../documents/open-target";
import type { EditorScope } from "../editor-scope";
import { operationFeedbackOf } from "../operation-feedback";
import type { PagedEditor } from "../paged-editor";
import { writesBackTo } from "../picker-types";
import { isReplaceDeclined } from "../replace-guard";

const M = defineMessages("shell.applicationFiles", {
  moduleMissing:
    "This editor is not ready: a part of it did not load. Reload the page.",
  otherFormat:
    "{name} was not opened. This editor opens {formats}. The open document is unchanged.",
  openFailed:
    "{name} could not be opened: {reason} The open document is unchanged.",
  newFailed:
    "The new document could not be created: {reason} The open document is unchanged.",
  finishEdit: "finish the entry",
});

/** What came of a request. `paged`: it is not this door's; the editor's own
 *  path goes on. */
export type KindOutcome = "paged" | "opened" | "kept" | "failed" | "yielded";

const reasonOf = (err: unknown): string => {
  const said = (err instanceof Error ? err.message : String(err)).trim();
  return /[.!?]$/.test(said) ? said : `${said}.`;
};

/** Put what is being typed into the open document; false when it cannot go
 *  in, which is said, and the person goes on typing. */
export async function finishKindEdit(
  scope: EditorScope,
  action: string = t(M.finishEdit),
): Promise<boolean> {
  const doc = kindDocumentOf(scope);
  if (!doc) return true;
  try {
    await doc.kind.finishEdit();
    return true;
  } catch (err) {
    operationFeedbackOf(scope).report({
      action,
      outcome: "invalid-input",
      reason: reasonOf(err).replace(/\.$/, ""),
      document: "unchanged",
      source: doc.kind.id,
      prominent: true,
    });
    return false;
  }
}

/**
 * New, or Open of `file`, in an application: the entry is finished, unsaved
 * work is asked about, and the kind puts its document on screen. `agreed`:
 * the question was asked already, or the caller (a host) decides.
 */
export const openInApplication = (
  editor: PagedEditor,
  request: OpenRequest,
  sinks: OpenSinks,
): Promise<KindOutcome> =>
  keepsKindFiles(editor.scope)
    ? askingForDocument(
        editor.scope,
        () => open(editor, request, sinks),
        !request.yields && !request.recovered,
      )
    : Promise.resolve("paged");

interface OpenRequest {
  readonly file?: File;
  readonly from?: string;
  readonly agreed?: boolean;
  readonly yields?: boolean;
  /** The file is a recovery copy. */
  readonly recovered?: boolean;
}

async function open(
  editor: PagedEditor,
  request: OpenRequest,
  sinks: OpenSinks,
): Promise<KindOutcome> {
  const { scope, client } = editor;
  let kind: DocumentKindContribution | null;
  try {
    kind = await whenDocumentKind(editor);
  } catch (err) {
    console.error(err);
    sinks.pushWarning(t(M.moduleMissing));
    return "failed";
  }
  if (!kind) return "paged";
  const { file } = request;
  if (file && !formatOfFile(kind, file.name)) {
    // A document of pages is kept as `.paged` too, by the editor itself.
    if (!holdsItsDocument(kind) && writesBackTo(file.name)) return "paged";
    sinks.pushWarning(
      t(M.otherFormat, { name: file.name, formats: openExtensions(kind) }),
    );
    sinks.setStatus(`open failed: ${file.name} is no ${kind.title}`);
    return "failed";
  }
  if (!request.agreed && !request.yields) {
    if (!(await finishKindEdit(scope))) return "kept";
    const go = await confirmOpen(scope, client, {
      action: file
        ? t(REPLACE.opening, { name: file.name })
        : t(REPLACE.creatingNew),
      documentName: file?.name ?? null,
      from: request.from ?? null,
    });
    if (!go) return "kept";
  }
  try {
    const shown = await openKindDocument(editor, kind, {
      file,
      yields: request.yields,
      recovered: request.recovered,
    });
    if (!shown) return "yielded";
    await startTyping(editor, kind);
    return "opened";
  } catch (err) {
    if (isReplaceDeclined(err)) return "kept";
    console.error(err);
    const reason = reasonOf(err);
    sinks.pushWarning(
      file
        ? t(M.openFailed, { name: file.name, reason })
        : t(M.newFailed, { reason }),
    );
    sinks.setStatus(`open failed: ${file?.name ?? kind.title}`);
    return "failed";
  }
}

/** Stand the caret where the document begins, with its context's first tool
 *  where that one is entered by tool: the next key goes into the text. */
async function startTyping(
  { registries, contentSelection, tool }: PagedEditor,
  kind: DocumentKindContribution,
): Promise<void> {
  const at = await kind.startAt?.().catch(() => null);
  if (!at) return;
  const type = registries.documentContext.get()?.type;
  const context = type && registries.editContexts.get(type);
  const first =
    context && context.entryMode === "tool" ? context.toolIds?.[0] : undefined;
  if (first) tool.setBaseTool(first as ToolId);
  contentSelection.setContentSelection(at);
}
