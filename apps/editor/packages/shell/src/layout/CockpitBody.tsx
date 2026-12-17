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

import type React from "react";
import { ContextToolbar } from "../chrome/ContextToolbar";
import { RailFillStroke } from "../chrome/FillStrokeCluster";
import { Header } from "../chrome/Header";
import { ModeSwitcher } from "../chrome/ModeSwitcher";
import { PanelRail } from "../chrome/PanelRail";
import { ActionsBar } from "../chrome/RegionItems";
import { ScreenModeSelector } from "../chrome/ScreenModeSelector";
import { SoftProofToggle } from "../chrome/SoftProofToggle";
import { ToolRail } from "../chrome/rail/ToolRail";
import { CockpitLayout } from "../cockpit/CockpitLayout";
import { useFocusWorkspace } from "../cockpit/focus-workspace";
import { useRightDrawer, useWorkspaceClass } from "../cockpit/workspace-class";
import { useChromeRegions } from "../state/chrome-regions";
import { useCompactLayout } from "../state/compact";
import { useOptionalPaged } from "../state/paged-editor";
import type { ShellBodyProps } from "./shell-body";
import { ShellNotices, ShellServices } from "./ShellServices";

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

  return (
    <div
      style={shellStyle}
      data-shell-body="cockpit"
      data-focus-workspace={focus || undefined}
    >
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

      <ShellNotices notices={notices} />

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

      <ShellServices sinks={sinks} />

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
