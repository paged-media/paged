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
//   (a fill profile's form: a column beside the canvas; on a phone first,
//   or a sheet under the canvas; FormRegion.tsx, editor ADR 294)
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
import { RailSettings } from "../../chrome/rail/RailSettings";
import { ToolRail } from "../../chrome/rail/ToolRail";
import { DOCK_MAX_PX, fitDocks, maxDockWidth } from "../../cockpit/dock-sizing";
import { useAdaptiveWorkspace } from "../../cockpit/workspace-class";
import { useChromeRegions } from "../../state/chrome-regions";
import { useCompactLayout, useEditorWidth } from "../../state/compact";
import { useDensity } from "../../state/density";
import { PerDocument } from "../../state/documents/per-document";
import { useOptionalEditContextStack } from "../../state/edit-context-stack";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useOptionalPaged } from "../../state/paged-editor";
import type { ShellBodyProps } from "../shell-body";
import { ShellNotices, ShellServices } from "../ShellServices";
import {
  FORM_FIRST_STYLE,
  FormColumn,
  FormPane,
  PreviewPane,
  PreviewToggle,
  useFormRegion,
} from "../FormRegion";
import { DENSITY_FACTOR, NOMINAL_RAIL, useAllocator } from "./allocation";
import { DEFAULT_DOCK_WIDTH } from "./composition";
import { useDirectLayout } from "./direct-layout-state";
import { DirectHeader } from "./DirectHeader";
import { DirectPanelPicker } from "./DirectPanelPicker";
import { Dock } from "./Dock";
import { dockWidth } from "./layout-model";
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

/** The form of a fill profile as a column (editor ADR 294), at the width
 *  the workspace keeps for it; it gives way so the canvas keeps its
 *  working minimum, never below a dock's. */
function FormDock({
  panelId,
  placement,
  beside,
  hidden,
}: {
  panelId: string;
  placement: "before" | "after";
  /** What else stands beside the canvas: the tool rail (CSS px). */
  beside: number;
  hidden: boolean;
}) {
  const { workspace, resizeDock } = useDirectLayout();
  const adaptive = useAdaptiveWorkspace();
  const room = useEditorWidth() - beside;
  const chosen = dockWidth(workspace, "form");
  return (
    <FormColumn
      panelId={panelId}
      placement={placement}
      width={
        adaptive ? (fitDocks(room, { form: chosen }).form ?? chosen) : chosen
      }
      max={adaptive ? maxDockWidth(room, 0) : DOCK_MAX_PX}
      defaultWidth={DEFAULT_DOCK_WIDTH.form}
      onResize={(px) => resizeDock("form", px)}
      hidden={hidden}
    />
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
  // `header` stands for the document row the same way: the cockpit's
  // header holds the document's name and its save state.
  const documentRow = chrome.has("document-row") && chrome.has("header");
  // The page strip, where nothing else of the profile shows the pages.
  const thumbnails = !chrome.has("left") && !shelf;
  const form = useFormRegion();
  const formFirst = form?.placement === "first";
  const [previewOpen, setPreviewOpen] = useState(false);
  const rail = chrome.has("tool-rail") && !railHidden && !compactLayout;
  const density = DENSITY_FACTOR[useDensity()];
  const formDock = (placement: "before" | "after") =>
    form?.placement === placement ? (
      <FormDock
        panelId={form.panelId}
        placement={placement}
        beside={rail ? NOMINAL_RAIL * density : 0}
        hidden={!shows("docks")}
      />
    ) : null;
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
        {/* A form that comes first folds the canvas away; the document's
         *   name and state stay above both. */}
        {documentRow && formFirst && <DocumentRow status={status} />}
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

      <div
        data-compact-layout={compactLayout ?? undefined}
        style={formFirst ? bodyStackStyle : bodyRowStyle}
      >
        {formFirst && (
          <PreviewToggle
            open={previewOpen}
            onToggle={() => setPreviewOpen((open) => !open)}
          />
        )}
        {formDock("before")}
        {rail && (
          <div
            data-dl-region="tool-rail"
            style={{ display: shows("toolRail") ? "contents" : "none" }}
          >
            <ToolRail
              hostToolIds={hostToolIds}
              // The brief's rail is one column; Expanded is a preference
              // (editor ADR 1255).
              defaultLayout="single"
              foot={<RailFillStroke compact />}
              footEnd={<RailSettings />}
            />
          </div>
        )}
        {chrome.has("left") && (
          <Dock
            side="left"
            stripHidden={stripHidden}
            hidden={hidden || formFirst}
          />
        )}
        {/* The work column, beside the rail and the left dock (which reach
         *   the window's foot): the canvas under its document row, the
         *   right dock, and the shelf under both. One tree for both
         *   arrangements, so the canvas stays mounted. */}
        <div style={formFirst ? contentsStyle : columnStyle}>
          <div style={formFirst ? contentsStyle : bodyRowStyle}>
            <div style={formFirst ? contentsStyle : columnStyle}>
              {documentRow && !formFirst && (
                <div style={{ display: focus ? "none" : "contents" }}>
                  <DocumentRow status={status} />
                </div>
              )}
              <PreviewPane folds={formFirst} open={previewOpen}>
                <CanvasColumn
                  canvasComponent={canvasComponent}
                  onFile={onFile}
                  region="canvas"
                  // The document row names the document, and the Pages group
                  // and the shelf show the pages: no title bar, and a page
                  // strip only for a profile without either.
                  furniture={{ titleBar: false, thumbnails }}
                  sheetFormId={
                    form?.placement === "sheet" ? form.panelId : null
                  }
                />
              </PreviewPane>
            </div>
            {formFirst && (
              <FormPane panelId={form.panelId} style={FORM_FIRST_STYLE} />
            )}
            {formDock("after")}
            {chrome.has("right") && (
              <Dock
                side="right"
                stripHidden={stripHidden}
                hidden={hidden || compactLayout !== null}
              />
            )}
          </div>
          {shelf && shows("shelf") && <Shelf />}
        </div>
      </div>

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

const columnStyle: CSSProperties = {
  ...bodyRowStyle,
  flexDirection: "column",
};

/** A wrapper the form-first stack does without. */
const contentsStyle: CSSProperties = { display: "contents" };

/** A form that comes first (editor ADR 294): one under the other. */
const bodyStackStyle: CSSProperties = {
  ...bodyRowStyle,
  flexDirection: "column",
};
