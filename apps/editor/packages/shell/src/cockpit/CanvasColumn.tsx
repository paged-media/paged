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

// The canvas column — the work area's `main` landmark (F-50, ADR 259):
// the rulers, the viewport on the canvas
// surround (or the mode's or a module's view in its place), the canvas's
// controllers, the field sheet, the page strip and the status items. The
// Direct Layout workspace (layout/direct/) puts the rest around it.

import { useStrings } from "@paged-media/strings";
import {
  Activity,
  type ComponentType,
  type CSSProperties,
  type PointerEvent,
} from "react";

import { StatusBar } from "../chrome/ContributedBarItems";
import { canvasViewportSurfaceProps } from "../focus/canvas-surface";
import { Icon } from "../icons";
import type { PanelProps } from "../registries/panel";
import { useChromeRegions } from "../state/chrome-regions";
import { useTouchSized } from "../state/compact";
import { useOptionalDocument } from "../state/document-context";
import {
  keepsKindFiles,
  useApplicationStage,
} from "../state/documents/document-kind";
import { PerDocument } from "../state/documents/per-document";
import { useEditorScope } from "../state/editor-scope";
import { useRegistryView } from "../state/live";
import { usePaged } from "../state/paged-editor";
import { useRegistries } from "../state/registries-context";
import { useWorkflowMode } from "../state/workflow-mode-context";
import { ApplicationStart } from "./ApplicationStart";
import { GuideDragController } from "./canvas-frame/GuideDragController";
import { LoadedThreadHint } from "./canvas-frame/LoadedThreadHint";
import { CanvasLoadingStatus } from "./canvas-frame/LoadingStatus";
import { ProofBadge } from "./canvas-frame/ProofBadge";
import { HRuler, VRulerStrip } from "./canvas-frame/Rulers";
import { ThreadingController } from "./canvas-frame/ThreadingController";
import { ThumbnailRail } from "./canvas-frame/ThumbnailRail";
import { CanvasDropZone } from "./drop-zone";
import {
  focusWorkspaceStrings,
  setFocusWorkspace,
  useFocusWorkspace,
  useFocusWorkspaceKey,
} from "./focus-workspace";
import { COCKPIT } from "./messages";
import { ModuleViewHost } from "./ModuleViewHost";
import { PanelHost } from "./PanelHost";
import { PresentationChrome } from "./PresentationChrome";
import { TouchZoomControls, TouchZoomRow } from "./TouchZoom";

export interface CanvasColumnProps {
  /** The document viewport (apps/canvas's CanvasPanel). */
  canvasComponent: ComponentType<PanelProps>;
  /** A file dropped on the canvas; `at` is where (a picture is placed
   *  there, F-03). */
  onFile?: (file: File, at?: { clientX: number; clientY: number }) => void;
  /** A press anywhere in the column, before it reaches the canvas. */
  onPointerDownCapture?: (e: PointerEvent<HTMLElement>) => void;
  /** The field sheet's panel under the canvas (editor ADR 294), or null. */
  sheetFormId?: string | null;
  /** The page strip under the canvas, as the profile and the features say;
   *  false where the Pages group or the shelf shows the pages. */
  thumbnails: boolean;
  /** The Direct Layout region name (`data-dl-region`), when it has one. */
  region?: string;
}

export function CanvasColumn({
  canvasComponent: CanvasComponent,
  onFile,
  onPointerDownCapture,
  sheetFormId = null,
  thumbnails: offersThumbnails,
  region,
}: CanvasColumnProps) {
  const strings = useStrings();
  const paged = usePaged();
  const scope = useEditorScope();
  const chrome = useChromeRegions();
  const features = useRegistryView(useRegistries().features);
  const focus = useFocusWorkspace();
  // Canvas furniture: the profile's (absent, never rendered) and the
  // features' (switched at runtime), both must allow it.
  const rulers = chrome.canvas.rulers && features.allows("chrome", "rulers");
  const thumbnails =
    offersThumbnails &&
    chrome.canvas.thumbnails &&
    features.allows("chrome", "thumbnails");
  const modes = useRegistryView(useRegistries().modes);
  const { mode } = useWorkflowMode();
  const slots = modes.get(mode)?.slots;
  const canvasOverride = slots?.canvas?.startsWith("panel:")
    ? slots.canvas.slice("panel:".length)
    : undefined;
  // Editor ADR 306 — a module view (a slide sorter) takes the canvas's
  // place the same way, and wins over the mode's panel while shown.
  const views = useRegistryView(useRegistries().views);
  const activeViewId = views.active();
  const moduleView = activeViewId ? views.get(activeViewId) : undefined;
  // Export-style modes replace the document viewport with a centred
  // work surface — no rulers / filmstrip around it (kit canvas.jsx).
  const isOverride = canvasOverride != null || moduleView !== undefined;
  // An application with documents of its own shows them in the mode's panel
  // (editor ADR 1266): the row under it stays, and with nothing open its
  // start screen takes the panel's place.
  const application =
    canvasOverride !== undefined && keepsKindFiles(scope) && !moduleView;
  const stage = useApplicationStage();
  // Zoom buttons under the canvas are for a fill shape and for a profile
  // without the shelf (a viewer): a whole editor has its zoom there,
  // touch-sized itself.
  const shelf = chrome.has("shelf") && chrome.has("mode-bar");
  const touchZoom =
    useTouchSized() && (chrome.compact !== null || !shelf) && !isOverride;
  const sheet = sheetFormId !== null;
  const doc = useOptionalDocument();
  const strip =
    !isOverride &&
    thumbnails &&
    !sheet &&
    !focus &&
    (doc?.handle?.pageIds.length ?? 0) > 1;
  const loadingStage = application
    ? stage === "open"
      ? "ready"
      : stage
    : doc?.loading
      ? (doc.loading.stage ?? "recognized")
      : doc?.handle
        ? "ready"
        : undefined;
  const focusWords = focusWorkspaceStrings();
  // The brief's 07.12: the exit names the shortcut this platform runs.
  const focusKey = useFocusWorkspaceKey();

  return (
    <main
      data-cockpit-main
      data-dl-region={region}
      aria-label={strings.t(COCKPIT.document)}
      onPointerDownCapture={onPointerDownCapture}
      style={{
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        background: "var(--pg-bg)",
        position: "relative",
      }}
    >
      {/* Editor ADR 304 — a presentation hides the chrome. */}
      <PresentationChrome />
      {!isOverride && rulers && <HRuler />}
      {/* The drop target (drop-zone.tsx): a Data panel field, table or
          record is placed on the document (editor ADR 291), a file goes
          to `onFile`. */}
      <CanvasDropZone
        acceptsDataDrops={!isOverride}
        onFile={onFile}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          background: isOverride ? "var(--pg-bg)" : "var(--canvas-surround)",
          position: "relative",
          // Clipped, not hidden: a field that takes the keys near an edge
          // scrolled the whole canvas under the bar over it.
          overflow: "clip",
        }}
      >
        {!isOverride && rulers && <VRulerStrip />}
        {/* W2.8 — `data-paged-viewport` tags the viewport wrapper so
            the GuideDragController can invert client → document
            coordinates against the same rect the canvas uses. */}
        <div
          data-paged-viewport
          // UXI-PRF-003 — the load's stage, "ready" once it is done.
          data-loading-stage={loadingStage}
          // ADR 234 — the document canvas is a keyboard surface: Tab
          // reaches it, and a click in it makes Tab the chrome toggle.
          {...(isOverride ? null : canvasViewportSurfaceProps)}
          style={{ flex: 1, minWidth: 0, position: "relative" }}
        >
          <Activity mode={isOverride ? "hidden" : "visible"} name="canvas">
            <CanvasComponent paged={paged} api={{ id: "paged.canvas" }} />
          </Activity>
          {/* Progressive loading (F-53): the stage and, until the first
              page is composed, the pages' outlines. */}
          {!isOverride && <CanvasLoadingStatus />}
          {/* Proof view says what it shows (editor ADR "Editing aids and
              Proof view"). */}
          {!isOverride && <ProofBadge />}
          {/* Direct Layout R02 — a loaded thread says what the next press
              on the canvas does and how to leave. */}
          {!isOverride && <LoadedThreadHint />}
          {moduleView ? (
            // Drawn for the document on screen: another one's starts over.
            <PerDocument>
              <ModuleViewHost view={moduleView} />
            </PerDocument>
          ) : (
            canvasOverride != null &&
            (application && stage !== "open" ? (
              <ApplicationStart />
            ) : (
              <PanelHost id={canvasOverride} />
            ))
          )}
        </div>
        {focus && (
          <button
            type="button"
            data-focus-exit
            title={focusWords.exit}
            aria-label={focusWords.exit}
            onClick={() => setFocusWorkspace(scope, false)}
            style={focusExitStyle}
          >
            <Icon name="ui-x" size={14} />
            {focusWords.exit}
            {focusKey !== null && (
              <kbd data-focus-exit-key style={focusKeyStyle}>
                {focusKey}
              </kbd>
            )}
          </button>
        )}
      </CanvasDropZone>
      {/* W2.8 — headless guide-drag controller (ruler → drag →
          insert/move/delete guide). Only on the real canvas surface,
          not the export-style overrides (which have no rulers). */}
      {!isOverride && (
        <PerDocument>
          <GuideDragController />
        </PerDocument>
      )}
      {/* W2.9 — headless threading controller (out-port → loaded
          cursor → linkFrames / insertTextFrame; overset badge set). */}
      {!isOverride && (
        <PerDocument>
          <ThreadingController />
        </PerDocument>
      )}
      {touchZoom && !strip && <TouchZoomRow />}
      {sheetFormId !== null && (
        <section
          data-field-sheet
          aria-label={strings.t(COCKPIT.fields)}
          style={{
            flexShrink: 0,
            maxHeight: "55%",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            overflow: "auto",
            borderTop: "1px solid var(--chrome-border)",
            borderRadius: "var(--radius-lg) var(--radius-lg) 0 0",
            background: "var(--chrome-panel-bg)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <PanelHost id={sheetFormId} />
        </section>
      )}
      {strip && (
        <ThumbnailRail end={touchZoom ? <TouchZoomControls /> : null} />
      )}
      {/* Editor ADR 298 — the status items of the active context (a Word
          document's page and word counts); absent when none apply. */}
      {(!isOverride || application) && !focus && <StatusBar />}
    </main>
  );
}

const focusKeyStyle: CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const focusExitStyle: CSSProperties = {
  position: "absolute",
  top: 10,
  right: 12,
  zIndex: 30,
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  height: 28,
  padding: "0 10px",
  borderRadius: "var(--radius-full)",
  border: "1px solid var(--pg-border)",
  background: "var(--elevated)",
  color: "var(--pg-fg)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
  boxShadow: "var(--shadow-2)",
};
