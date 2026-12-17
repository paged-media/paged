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

// The cockpit body: the header and the bars above the work area, the body
// row (the tool rail, the fixed cockpit layout and the panel rail), the mode
// switcher, and the shell's palette, dialogs, controllers and toasts.

import { useStrings } from "@paged-media/strings";
import type React from "react";
import { supportsSharedArrayBuffer } from "@paged-media/client";
import { CommandPalette } from "../chrome/CommandPalette";
import { DIALOG_NAMES, DialogErrorBoundary } from "../chrome/ContainedError";
import { ContextToolbar } from "../chrome/ContextToolbar";
import { EditContextBreadcrumb } from "../chrome/EditContextBreadcrumb";
import { EngineFailureNotice } from "../chrome/EngineFailureNotice";
import { ExportPdfDialog } from "../chrome/export-pdf/ExportPdfDialog";
import { RailFillStroke } from "../chrome/FillStrokeCluster";
import { Header } from "../chrome/Header";
import { ModeSwitcher } from "../chrome/ModeSwitcher";
import { NewDocumentDialog } from "../chrome/NewDocumentDialog";
import { PanelRail } from "../chrome/PanelRail";
import { RecoveryPrompt } from "../chrome/RecoveryPrompt";
import { ActionsBar } from "../chrome/RegionItems";
import { ReplaceDocumentPrompt } from "../chrome/ReplaceDocumentPrompt";
import { ScreenModeSelector } from "../chrome/ScreenModeSelector";
import { SoftProofToggle } from "../chrome/SoftProofToggle";
import { ToolRail } from "../chrome/rail/ToolRail";
import { FeedbackToasts } from "../chrome/FeedbackToasts";
import { CockpitLayout } from "../cockpit/CockpitLayout";
import { useFocusWorkspace } from "../cockpit/focus-workspace";
import { useRightDrawer, useWorkspaceClass } from "../cockpit/workspace-class";
import { DemoOverlay, DemoSpotlight } from "../demo/overlay";
import { DropIntentOverlay } from "../overlays/drop-intent-overlay";
import { useChromeRegions } from "../state/chrome-regions";
import { useCompactLayout } from "../state/compact";
import { EditContextController } from "../state/edit-context-controller";
import { LOAD } from "../state/messages";
import { useOptionalPaged } from "../state/paged-editor";
import { RecoveryController } from "../state/recovery-controller";
import { SaveStateController } from "../state/save-state-controller";
import { SubContextController } from "../state/sub-context-controller";
import type { ShellBodyProps } from "./shell-body";

export function CockpitBody({
  onFile,
  status,
  sinks,
  hostToolIds,
  chromeHide: { railHidden, panelsHidden, setPanelsHidden },
  headerExtras,
  notices,
  modes,
  panelRail,
  canvasComponent,
  children,
}: ShellBodyProps) {
  const chrome = useChromeRegions();
  // A fill shape on a phone (editor ADR 294): one finger pans and a tap
  // selects, so the tool rail gives way to the canvas.
  const compactLayout = useCompactLayout();
  // The Focus workspace (cockpit/focus-workspace.ts): only the canvas and
  // the tool rail stay; the chrome below is hidden, not unmounted, so
  // leaving it brings the layout back as it was.
  const focus = useFocusWorkspace();
  // A narrow workspace (cockpit/workspace-class.ts) shows the right dock as
  // a drawer: the panel rail opens it.
  const narrow = useWorkspaceClass() === "narrow";
  const [drawerOpen, setDrawerOpen] = useRightDrawer();
  const actionsRegion = chrome.region("actions-bar");
  const actionsItems =
    actionsRegion === null
      ? []
      : actionsRegion.kind === "list"
        ? actionsRegion.items
        : actionsRegion.append;
  const paged = useOptionalPaged();
  const sabSupported = supportsSharedArrayBuffer();
  const strings = useStrings();

  return (
    <div style={shellStyle} data-focus-workspace={focus || undefined}>
      {/* The Focus workspace hides the bars above the body row. Hidden by
            style, not an <Activity>: a menu that ran the command closes in
            the same event, and a hidden <Activity> would hold that close
            (and its portalled menu) back until the bars came back. */}
      <div style={{ display: focus ? "none" : "contents" }}>
        {chrome.has("header") && (
          <Header onFile={onFile} headerExtras={headerExtras} status={status} />
        )}

        {/* The actions bar: host actions and commands a template shape
         *  shows under the header (docs/composable-editor.md §5.2). */}
        {actionsItems.length > 0 && <ActionsBar items={actionsItems} />}

        {/* Cockpit — the mode-aware context toolbar (only when the
         *  app contributed modes; chrome stays lean otherwise). */}
        {chrome.has("context-toolbar") &&
          modes &&
          modes.length > 0 &&
          !railHidden && <ContextToolbar paged={paged} />}
      </div>

      {!sabSupported && (
        <div style={warningStyle}>{strings.t(LOAD.reducedMode)}</div>
      )}

      {/* W3.2 — the edit-context breadcrumb (B-02/W-03). Renders only
       *   while a context is active; the default surface is unchanged.
       *   The controller (side-effect-only) wires Esc-pop, panel
       *   emphasis, tool focus, and selection-driven auto-exit. */}
      <EditContextController />
      <SubContextController />
      <EditContextBreadcrumb />
      <EngineFailureNotice />
      {notices}

      {/* Body row: the left tool rail, the fixed cockpit layout (the
       *   work area) and the right-edge panel rail. */}
      <div style={bodyRowStyle}>
        {chrome.has("tool-rail") && !railHidden && !compactLayout && (
          <ToolRail
            hostToolIds={hostToolIds}
            foot={
              <>
                <RailFillStroke />
                <SoftProofToggle />
                <ScreenModeSelector />
              </>
            }
          />
        )}
        <CockpitLayout
          canvasComponent={canvasComponent}
          panelsHidden={panelsHidden}
          onFile={onFile}
        />
        {chrome.has("panel-rail") &&
          !railHidden &&
          !focus &&
          panelRail &&
          panelRail.length > 0 && (
            <PanelRail
              items={panelRail}
              // A closed drawer is a hidden dock: a rail button opens it.
              panelsHidden={panelsHidden || (narrow && !drawerOpen)}
              onRevealPanels={() => {
                setPanelsHidden(false);
                if (narrow) setDrawerOpen(true);
              }}
            />
          )}
      </div>

      {/* Cockpit — the bottom mode switcher. */}
      {/* `> 1`, not `> 0`: a switcher offering ONE choice is a control
            that cannot do anything, and this project's own standard says a
            dead affordance is worse than an absent one — the user reads it
            as a fault in their own input. Solo mode registers exactly one
            mode; the six-mode editor is unaffected. */}
      {chrome.has("mode-bar") &&
        modes &&
        modes.length > 1 &&
        !railHidden &&
        !focus && <ModeSwitcher />}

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
        <ExportPdfDialog />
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
      {/* Editor ADR 1205 — what a dragged file will do, at the pointer. */}
      <DropIntentOverlay />
      {/* Editor ADR 1203 — the save state follows the open document. */}
      <SaveStateController />
      {/* Editor ADR 1204 — the recovery journal: checkpoints of unsaved
       *   work, and the prompt that offers a crashed session's back. */}
      <RecoveryController />
      <DialogErrorBoundary
        id="recovery"
        name={strings.t(DIALOG_NAMES.recoveryPrompt)}
      >
        <RecoveryPrompt sinks={sinks} />
      </DialogErrorBoundary>
      {/* Editor ADR "Operation feedback" — the one toast channel. */}
      <FeedbackToasts />

      {/* Canvas-app-specific integration: hooks (keyboard
       *   shortcuts, camera tweens, text editing) that read from
       *   the editor contexts but live in apps/canvas because they
       *   key off canvas-specific helpers. Renders nothing. */}
      {children}
    </div>
  );
}

const shellStyle: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  background: "hsl(var(--paged-bg))",
  color: "hsl(var(--paged-fg))",
  display: "flex",
  flexDirection: "column",
  // The element the editor is mounted in decides its size (an embedding
  // host's container, or the page's full-viewport #root).
  height: "100%",
  width: "100%",
};

const bodyRowStyle: React.CSSProperties = {
  display: "flex",
  flex: 1,
  minHeight: 0,
};

const warningStyle: React.CSSProperties = {
  border: "1px solid var(--status-review)",
  background: "color-mix(in srgb, var(--status-review) 12%, transparent)",
  color: "var(--status-review)",
  borderRadius: "var(--radius-md)",
  padding: 8,
  fontSize: 12,
  margin: 8,
};
