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

// The shell's public names for the documents an editor holds open (editor
// ADR 1250): the document scopes, the sessions, where an open lands and
// who hears of it, and the providers that draw and serve them.

export {
  documentScoped,
  documentScopeOf,
  editorScopeOf,
  isActiveDocumentScope,
  useOwnEditorScope,
} from "../editor-scope";
export {
  inOpeningView,
  noteOpeningView,
  takeFirstFit,
} from "../camera-context";
export {
  closeDocumentTab,
  confirmLeave,
  editorOnScreen,
  editorWithDocument,
} from "../commands/file-commands";
export {
  allowsSeveralDocuments,
  documentIdOf,
  documentSessionOf,
  documentSessionsOf,
  liveDocumentOf,
  MULTIPLE_DOCUMENTS_FEATURE,
  showDocumentOf,
  useDocumentSessions,
  type DocumentSession,
  type DocumentSessions,
  type DocumentSessionsSnapshot,
  type DocumentSwitch,
  type LeaveReason,
} from "./sessions";
export { onEachDocument, onShownDocument } from "./follow";
export {
  adoptKindDocument,
  applicationKindOf,
  applicationOf,
  applicationStage,
  caretKeysAreSystem,
  documentKindOf,
  formatOfFile,
  historyKindOf,
  holdsItsDocument,
  keepsKindFiles,
  acceptKindLosses,
  textIsDocument,
  kindDocumentDirty,
  kindDocumentOf,
  kindDocumentSaved,
  kindRecoveryCopy,
  moduleDocumentOf,
  onKindDocument,
  onKindHistory,
  onModuleRevision,
  openFormats,
  openKindDocument,
  saveFormats,
  setApplication,
  useKindDocument,
  whenDocumentKind,
  type ApplicationSetup,
  type KindDocument,
} from "./document-kind";
export { documentInPlace, savingDocument } from "./running-save";
export { finishToolWork, setToolWork, type ToolWork } from "../tool-work";
export {
  finishKindEdit,
  openInApplication,
  type KindOutcome,
} from "../commands/application-files";
export {
  askKindLosses,
  askKindName,
  type KindDestination,
  type KindSavePurpose,
} from "../kind-save-questions";
export { sessionOfFileHandle, sessionOfLibraryDocument } from "./already-open";
export { editorOfSession, editorShown } from "./editor-of";
export { selectionOfDocument } from "../selection-context";
export {
  documentNames,
  documentNameOf,
  documentTitleOf,
  onDocumentNames,
} from "./names";
export {
  confirmOpen,
  openDocumentIn,
  type OpenOutcome,
  type OpenSinks,
  type OpenTarget,
} from "./open-target";
export {
  DocumentSessionsProvider,
  OpenDocumentServices,
  PerDocument,
} from "./per-document";
export {
  notifyImported,
  onImported,
  withImportHooksSuppressed,
  type ImportedFile,
} from "../import-hooks";
export { documentRecordOf, type DocumentRecord } from "../document-context";
export {
  allowImportReplace,
  currentImportName,
  importReplaceAllowed,
  importsForKind,
  setPendingImportSource,
  takePendingImportSource,
} from "../import-source";
export { ApplicationStart } from "../../cockpit/ApplicationStart";
