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

// The Direct Layout body (editor ADRs 1247, 1248 and 1251; brief ch03 and
// ch07): the same editor as the cockpit's body (CockpitBody.tsx), with the
// same props, laid out as the brief's working arrangement:
//
//   header             48 px   brand · menus · search · workspace · Export
//   document row       36 px   tabs · document › page › selection · save · Undo Redo · Proof
//   bar                         the control bar (editor ADR 1254)
//   tool rail │ left dock │ canvas │ right dock
//               ~246 px               ~314 px
//   shelf              40 px   drawers · page · Fit · zoom · full screen · All panels
//
// Landmarks: the header (banner), the breadcrumb and the tool rail
// (navigation), the canvas column (main), the two docks (complementary),
// the shelf (contentinfo). Every region carries `data-dl-region`; panel
// tabs and contents carry `data-dl-id`, the panel's registration id.
//
// The canvas column, the notices and the services are the cockpit's own
// components (CanvasColumn, ShellNotices, ShellServices): there is one
// document model and one canvas, laid out twice until the flip.

import { useState, type CSSProperties } from "react";

import { CanvasColumn } from "../../cockpit/CanvasColumn";
import {
  useFocusOwnerReturn,
  useFocusWorkspace,
} from "../../cockpit/focus-workspace";
import { ContextToolbar } from "../../chrome/ContextToolbar";
import { ControlBar } from "../../chrome/control-bar/ControlBar";
import { RailFillStroke } from "../../chrome/FillStrokeCluster";
import { ActionsBar } from "../../chrome/RegionItems";
import { ScreenModeSelector } from "../../chrome/ScreenModeSelector";
import { SoftProofToggle } from "../../chrome/SoftProofToggle";
import { ToolRail } from "../../chrome/rail/ToolRail";
import { useChromeRegions } from "../../state/chrome-regions";
import { useCompactLayout } from "../../state/compact";
import { PerDocument } from "../../state/documents/per-document";
import { useOptionalEditContextStack } from "../../state/edit-context-stack";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useOptionalPaged } from "../../state/paged-editor";
import type { ShellBodyProps } from "../shell-body";
import { ShellNotices, ShellServices } from "../ShellServices";
import { useAllocator } from "./allocation";
import { DirectHeader } from "./DirectHeader";
import { DirectPanelPicker } from "./DirectPanelPicker";
import { Dock } from "./Dock";
import { DocumentRow } from "./DocumentRow";
import { MovePanelDialog } from "./MovePanelDialog";
import {
  FocusOptionsDialog,
  useFocusOptionsCommand,
} from "./FocusOptionsDialog";
import { useFocusRegions, type FocusRegions } from "./focus-regions";
import { Shelf } from "./Shelf";
import { WorkspaceDialogs } from "./WorkspaceDialogs";
import { useWorkspaceChooserRows } from "./workspace-chooser-menu";

/** The bar region (editor ADR 1254): the Direct Layout control bar. While
 *  a module's edit context is entered the context toolbar keeps the
 *  region, its segment holding the tool in hand and its options, unless
 *  the module contributes controls for that context (its bar, Direct
 *  Layout 09.60–09.70): then the control bar draws them, with the
 *  module's older groups through the adapter, and the trail floats over
 *  the work area. */
function DirectBar({ paged }: { paged: unknown }) {
  const entered = useOptionalEditContextStack()?.active ?? null;
  const controls = useRegistryView(useRegistries().controls);
  const contributed =
    entered !== null &&
    controls.list().some((c) => c.contexts.includes(entered.type));
  return entered && !contributed ? (
    <ContextToolbar paged={paged} />
  ) : (
    <ControlBar />
  );
}

export function DirectBody({
  onFile,
  status,
  sinks,
  hostToolIds,
  chromeHide: { railHidden, panelsHidden },
  headerExtras,
  notices,
  modes,
  canvasComponent,
  children,
}: ShellBodyProps) {
  const chrome = useChromeRegions();
  const compactLayout = useCompactLayout();
  // The Focus workspace (full screen from the shelf; the brief's 07.12):
  // the header and the document row clear, every other region stays as
  // the user chose (focus-regions.ts). Hidden, never unmounted, so the
  // docks come back at their widths with their panels, and the keyboard
  // focus returns to its owner from before.
  const focus = useFocusWorkspace();
  const kept = useFocusRegions();
  const shows = (region: keyof FocusRegions) => !focus || kept[region];
  const hidden = Boolean(panelsHidden) || !shows("docks");
  useFocusOwnerReturn(focus, useEditorScope());
  useFocusOptionsCommand();
  useWorkspaceChooserRows();
  const paged = useOptionalPaged();
  const actionsRegion = chrome.region("actions-bar");
  const actionsItems =
    actionsRegion === null
      ? []
      : actionsRegion.kind === "list"
        ? actionsRegion.items
        : actionsRegion.append;
  // ADR 274 amendment: `panel-rail` stands for the groups' tab strips and
  // `mode-bar` for the shelf, so a profile written for the cockpit keeps
  // its meaning here.
  const stripHidden = !chrome.has("panel-rail");
  const shelf = chrome.has("shelf") && chrome.has("mode-bar");
  // The root the responsive allocator measures (allocation.tsx).
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useAllocator(root);

  return (
    <div
      ref={setRoot}
      style={shellStyle}
      data-shell-body="direct"
      data-focus-workspace={focus || undefined}
    >
      <div style={{ display: focus ? "none" : "contents" }}>
        {chrome.has("header") && (
          <DirectHeader onFile={onFile} headerExtras={headerExtras} />
        )}
        {chrome.has("document-row") && <DocumentRow status={status} />}
        {actionsItems.length > 0 && <ActionsBar items={actionsItems} />}
      </div>
      {chrome.has("context-toolbar") &&
        modes &&
        modes.length > 0 &&
        !railHidden && (
          <div
            data-dl-region="bar"
            style={{
              ...barStyle,
              display: shows("contextToolbar") ? undefined : "none",
            }}
          >
            {/* A field of the bar that is being typed in, and what its
             *   controls last read, are of the document they were drawn
             *   for. */}
            <PerDocument>
              <DirectBar paged={paged} />
            </PerDocument>
          </div>
        )}

      <ShellNotices notices={notices} />

      <div style={bodyRowStyle}>
        {chrome.has("tool-rail") && !railHidden && !compactLayout && (
          <div
            data-dl-region="tool-rail"
            style={{ display: shows("toolRail") ? "contents" : "none" }}
          >
            <ToolRail
              hostToolIds={hostToolIds}
              // The brief's rail is one column; Expanded is a preference
              // (editor ADR 1255).
              defaultLayout="single"
              foot={
                <>
                  <RailFillStroke />
                  <SoftProofToggle />
                  <ScreenModeSelector />
                </>
              }
            />
          </div>
        )}
        {chrome.has("left") && (
          <Dock side="left" stripHidden={stripHidden} hidden={hidden} />
        )}
        <CanvasColumn
          canvasComponent={canvasComponent}
          onFile={onFile}
          region="canvas"
          // The document row names the document and the Pages group shows
          // the pages: no title bar, no page strip.
          furniture={{ titleBar: false, thumbnails: false }}
        />
        {chrome.has("right") && (
          <Dock side="right" stripHidden={stripHidden} hidden={hidden} />
        )}
      </div>

      {shelf && shows("shelf") && <Shelf />}

      <ShellServices sinks={sinks} />
      <MovePanelDialog />
      <DirectPanelPicker />
      <WorkspaceDialogs />
      <FocusOptionsDialog />

      {/* The canvas app's integration hooks; renders nothing. */}
      {children}
    </div>
  );
}

const shellStyle: CSSProperties = {
  fontFamily: "var(--font-sans)",
  background: "var(--pg-dock-bed)",
  color: "var(--pg-text-primary)",
  display: "flex",
  flexDirection: "column",
  height: "100%",
  width: "100%",
  overflow: "hidden",
};

const barStyle: CSSProperties = {
  flexShrink: 0,
  background: "var(--pg-bar)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
};

const bodyRowStyle: CSSProperties = {
  flex: 1,
  display: "flex",
  minHeight: 0,
  minWidth: 0,
};
