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

// What the body renders besides its layout: the notices under the bars
// (the reduced-mode warning, the edit-context breadcrumb and its
// controllers, the engine's failure, the host's notices) and the shell's
// services (the palette, the dialogs, the drop intent, the save and
// recovery controllers, the toasts). One component each, mounted by the
// Direct Layout workspace (direct/DirectBody.tsx).

import { useStrings } from "@paged-media/strings";
import type React from "react";
import type { ReactNode } from "react";
import { supportsSharedArrayBuffer } from "@paged-media/client";

import { CommandPalette } from "../chrome/CommandPalette";
import { DIALOG_NAMES, DialogErrorBoundary } from "../chrome/ContainedError";
import { EditContextBreadcrumb } from "../chrome/EditContextBreadcrumb";
import { EngineFailureNotice } from "../chrome/EngineFailureNotice";
import { ExportPdfDialog } from "../chrome/export-pdf/ExportPdfDialog";
import { FeedbackToasts } from "../chrome/FeedbackToasts";
import {
  FileConflictDialog,
  LibraryMovedDialog,
} from "../chrome/file-dialogs/conflict-dialogs";
import { SaveWorkingCopyDialog } from "../chrome/file-dialogs/SaveWorkingCopyDialog";
import { KindSaveDialog } from "../chrome/file-dialogs/KindSaveDialog";
import { UnpreparedDialog } from "../chrome/file-dialogs/UnpreparedDialog";
import { NewDocumentDialog } from "../chrome/NewDocumentDialog";
import { RecoveryPrompt } from "../chrome/RecoveryPrompt";
import { ReplaceDocumentPrompt } from "../chrome/ReplaceDocumentPrompt";
import { DemoOverlay, DemoSpotlight } from "../demo/overlay";
import { ChromeChordDialog } from "../focus/ChromeChordDialog";
import { useDropdownsHandBack } from "../focus/dropdown-return";
import { DropIntentOverlay } from "../overlays/drop-intent-overlay";
import { useChromeRegions } from "../state/chrome-regions";
import { EditContextController } from "../state/edit-context-controller";
import { LocationTrailController } from "../state/location-trail";
import { LOAD } from "../state/messages";
import { RecoveryController } from "../state/recovery-controller";
import {
  OpenDocumentServices,
  PerDocument,
} from "../state/documents/per-document";
import { KindHistoryKeys } from "../state/documents/kind-history-keys";
import { SaveStateController } from "../state/save-state-controller";
import { SubContextController } from "../state/sub-context-controller";
import { DeferredSettingsDirectory } from "../settings/settings-command";
import type { ShellSinks } from "../shell/shell-warning";

/** The strip under the bars: what the work area should know about. */
export function ShellNotices({ notices }: { notices?: ReactNode }) {
  const strings = useStrings();
  const sabSupported = supportsSharedArrayBuffer();
  return (
    <>
      {!sabSupported && (
        <div style={warningStyle}>{strings.t(LOAD.reducedMode)}</div>
      )}
      {/* W3.2 — the edit-context breadcrumb (B-02/W-03). Renders only
       *   while a context is active; the default surface is unchanged.
       *   The controller (side-effect-only) wires Esc-pop, panel
       *   emphasis, tool focus, and selection-driven auto-exit. */}
      <EditContextController />
      <PerDocument>
        <SubContextController />
      </PerDocument>
      <EditContextBreadcrumb />
      <EngineFailureNotice />
      {notices}
    </>
  );
}

/** The palette, the dialogs, the controllers and the toasts. */
export function ShellServices({ sinks }: { sinks: ShellSinks }) {
  const strings = useStrings();
  const chrome = useChromeRegions();
  useDropdownsHandBack();
  return (
    <>
      {chrome.has("palette") && (
        <DialogErrorBoundary
          id="command-palette"
          name={strings.t(DIALOG_NAMES.commandPalette)}
        >
          <CommandPalette />
        </DialogErrorBoundary>
      )}
      <DemoSpotlight />
      <DemoOverlay />
      {/* Each dialog in its own error net (chrome/ContainedError.tsx): one
       *   that throws closes and says so; the editor keeps working. */}
      <DialogErrorBoundary
        id="export-pdf"
        name={strings.t(DIALOG_NAMES.exportDialog)}
      >
        <PerDocument>
          <ExportPdfDialog />
        </PerDocument>
      </DialogErrorBoundary>
      {/* Direct Layout ST — Edit ▸ Settings ▸ All settings…, the settings directory. */}
      <DialogErrorBoundary
        id="settings"
        name={strings.t(DIALOG_NAMES.settingsDialog)}
      >
        <DeferredSettingsDirectory />
      </DialogErrorBoundary>
      {/* Editor ADR 1220 — File ▸ New document…. */}
      <DialogErrorBoundary
        id="new-document"
        name={strings.t(DIALOG_NAMES.newDocumentDialog)}
      >
        <NewDocumentDialog />
      </DialogErrorBoundary>
      <DialogErrorBoundary
        id="replace-document"
        name={strings.t(DIALOG_NAMES.replacePrompt)}
      >
        <ReplaceDocumentPrompt />
      </DialogErrorBoundary>
      {/* Direct Layout 13.11 and 13.12 — where a save goes when the
       *   document has no file of its own, and what happened when its file
       *   did not take the bytes. */}
      <DialogErrorBoundary
        id="save-dialogs"
        name={strings.t(DIALOG_NAMES.saveDialog)}
      >
        <UnpreparedDialog />
        <SaveWorkingCopyDialog />
        <KindSaveDialog />
        <LibraryMovedDialog />
        <FileConflictDialog />
      </DialogErrorBoundary>
      {/* ADR 1201 D-03 (amended) — the user's panel-hide chord. */}
      <ChromeChordDialog />
      {/* Editor ADR 1205 — what a dragged file will do, at the pointer. */}
      <DropIntentOverlay />
      {/* Editor ADR 1211, amendment of 2026-12-17 — what a place in the
       *   navigation history is, and the way back to one. */}
      <PerDocument>
        <LocationTrailController />
      </PerDocument>
      {/* Each open document's own services (editor ADR 1250): its save
       *   state (editor ADR 1203), and the checkpoints of its unsaved work
       *   in the recovery journal (editor ADR 1204), whose prompt offers a
       *   crashed session's back. */}
      <OpenDocumentServices>
        <SaveStateController />
        <KindHistoryKeys />
        <RecoveryController />
      </OpenDocumentServices>
      <DialogErrorBoundary
        id="recovery"
        name={strings.t(DIALOG_NAMES.recoveryPrompt)}
      >
        <RecoveryPrompt sinks={sinks} />
      </DialogErrorBoundary>
      {/* Editor ADR "Operation feedback" — the one toast channel. */}
      <FeedbackToasts />
    </>
  );
}

const warningStyle: React.CSSProperties = {
  border: "1px solid var(--status-review)",
  background: "color-mix(in srgb, var(--status-review) 12%, transparent)",
  color: "var(--status-review)",
  borderRadius: "var(--radius-md)",
  padding: 8,
  fontSize: "var(--dock-text)",
  margin: 8,
};
