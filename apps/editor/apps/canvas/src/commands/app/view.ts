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

// View menu: zoom, the named views, the fits and the view toggles, and the
// Layout menu's page keys and Go back / Go forward (all `paged.view.*`),
// with their keys.

import {
  commandNeeds,
  getViewToggle,
  pageNamed,
  scopeOf,
  toggleViewToggle,
  whenNeeds,
} from "@paged-media/shell";
import type {
  CommandContribution,
  KeybindingContribution,
  MenuItemContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import {
  PAGED_VIEW_ACTUAL_SIZE,
  PAGED_VIEW_CALIBRATED_SIZE,
  PAGED_VIEW_CALIBRATE_SCREEN,
  PAGED_VIEW_FIRST_PAGE,
  PAGED_VIEW_FIT_PAGE,
  PAGED_VIEW_FIT_SELECTION,
  PAGED_VIEW_FIT_SPREAD,
  PAGED_VIEW_GO_TO_PAGE,
  PAGED_VIEW_LAST_PAGE,
  PAGED_VIEW_NAVIGATE_BACK,
  PAGED_VIEW_NAVIGATE_FORWARD,
  PAGED_VIEW_NEXT_PAGE,
  PAGED_VIEW_PREVIOUS_PAGE,
  PAGED_VIEW_TOGGLE_DATA_MARKERS,
  PAGED_VIEW_TOGGLE_HEADING_ANCHORS,
  PAGED_VIEW_TOGGLE_ISSUE_MARKERS,
  PAGED_VIEW_TOGGLE_SNAP_TO_POINTS,
  PAGED_VIEW_TOGGLE_TEXT_THREADS,
  PAGED_VIEW_TOGGLE_TYPOGRAPHY,
  PAGED_VIEW_TOGGLE_XRAY,
  PAGED_VIEW_ZOOM_100,
  PAGED_VIEW_ZOOM_FIT,
  PAGED_VIEW_ZOOM_IN,
  PAGED_VIEW_ZOOM_OUT,
} from "./ids";
import type { AppCommandHandlers } from "./handlers";

/** How many places Back (or Forward) holds in the editor `state` is, 0
 *  when it cannot say. */
function navigationCount(state: unknown, which: "back" | "forward"): number {
  const s = state as {
    camera?: { navigation?: { state(): Record<string, number> } };
  } | null;
  return s?.camera?.navigation?.state()[which] ?? 0;
}

/** View: zoom, the named views and the fits; the page keys and Go back /
 *  Go forward the Layout menu lists; the view toggles. */
export function viewCommands(
  handlers: AppCommandHandlers,
): CommandContribution[] {
  return [
    {
      id: PAGED_VIEW_ZOOM_IN,
      title: t(M.zoomIn),
      category: "View",
      handler: () => handlers.zoomIn(),
    },
    {
      id: PAGED_VIEW_ZOOM_OUT,
      title: t(M.zoomOut),
      category: "View",
      handler: () => handlers.zoomOut(),
    },
    {
      id: PAGED_VIEW_ZOOM_100,
      title: t(M.zoom100),
      category: "View",
      handler: () => handlers.zoom100(),
    },
    {
      id: PAGED_VIEW_ZOOM_FIT,
      title: t(M.zoomFit),
      category: "View",
      handler: () => handlers.zoomFit(),
    },
    {
      id: PAGED_VIEW_ACTUAL_SIZE,
      title: t(M.actualSize),
      category: "View",
      handler: () => handlers.actualSize(),
    },
    {
      id: PAGED_VIEW_CALIBRATED_SIZE,
      title: t(M.calibratedSize),
      category: "View",
      handler: () => handlers.calibratedSize(),
    },
    {
      id: PAGED_VIEW_CALIBRATE_SCREEN,
      title: t(M.calibrateScreen),
      category: "View",
      handler: () => handlers.calibrateScreen(),
    },
    {
      id: PAGED_VIEW_NAVIGATE_BACK,
      title: t(M.navigateBack),
      category: "Layout",
      handler: () => handlers.navigateBack(),
      when: (paged) => navigationCount(paged, "back") > 0,
    },
    {
      id: PAGED_VIEW_NAVIGATE_FORWARD,
      title: t(M.navigateForward),
      category: "Layout",
      handler: () => handlers.navigateForward(),
      when: (paged) => navigationCount(paged, "forward") > 0,
    },
    {
      id: PAGED_VIEW_FIT_PAGE,
      title: t(M.fitPage),
      category: "View",
      handler: () => handlers.fitPage(),
    },
    {
      id: PAGED_VIEW_FIT_SPREAD,
      title: t(M.fitSpread),
      category: "View",
      handler: () => handlers.fitSpread(),
    },
    {
      id: PAGED_VIEW_FIT_SELECTION,
      title: t(M.fitSelection),
      category: "View",
      handler: () => handlers.fitSelection(),
    },
    {
      id: PAGED_VIEW_GO_TO_PAGE,
      title: t(M.goToPage),
      category: "Layout",
      args: {
        kind: "struct",
        fields: { page: { kind: "text" } },
      },
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: async (paged, payload) => {
        const page = String(
          (payload as { page?: unknown } | undefined)?.page ?? "",
        );
        const client = (
          paged as {
            client?: {
              collection<T>(name: "pages"): Promise<readonly T[]>;
            };
          } | null
        )?.client;
        const rows = client
          ? await client.collection<{
              selfId: string;
              index: number;
              name: string;
            }>("pages")
          : [];
        const row =
          rows.find((r) => r.selfId === page) ?? pageNamed(rows, page);
        if (!row) throw new Error(`notFound: ${t(M.noPage, { page })}`);
        handlers.goToPageId?.(row.selfId);
      },
    },
    {
      id: PAGED_VIEW_FIRST_PAGE,
      title: t(M.firstPage),
      category: "Layout",
      handler: () => handlers.goToPage("first"),
    },
    {
      id: PAGED_VIEW_PREVIOUS_PAGE,
      title: t(M.previousPage),
      category: "Layout",
      handler: () => handlers.goToPage("previous"),
    },
    {
      id: PAGED_VIEW_NEXT_PAGE,
      title: t(M.nextPage),
      category: "Layout",
      handler: () => handlers.goToPage("next"),
    },
    {
      id: PAGED_VIEW_LAST_PAGE,
      title: t(M.lastPage),
      category: "Layout",
      handler: () => handlers.goToPage("last"),
    },
    {
      id: PAGED_VIEW_TOGGLE_TEXT_THREADS,
      title: t(M.showTextThreads),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "textThreads");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_SNAP_TO_POINTS,
      title: t(M.snapToPoints),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "snapToPoints");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_HEADING_ANCHORS,
      title: t(M.showHeadingAnchors),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "headingAnchors");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_DATA_MARKERS,
      title: t(M.showDataMarkers),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "dataMarkers");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_ISSUE_MARKERS,
      title: t(M.showIssueMarkers),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "issueMarkers");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_XRAY,
      title: t(M.showXray),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "xray");
      },
    },
    {
      id: PAGED_VIEW_TOGGLE_TYPOGRAPHY,
      title: t(M.showTypography),
      category: "View",
      handler: (paged) => {
        toggleViewToggle(scopeOf(paged), "typography");
      },
    },
  ];
}

/** View, and the Layout rows of the `paged.view.*` page keys. */
export const VIEW_MENU_ITEMS: MenuItemContribution[] = [
  // View menu
  {
    path: "View/Zoom in",
    command: PAGED_VIEW_ZOOM_IN,
    order: 20,
    group: "zoom",
  },
  {
    path: "View/Zoom out",
    command: PAGED_VIEW_ZOOM_OUT,
    order: 30,
    group: "zoom",
  },
  {
    path: "View/Zoom to 100%",
    command: PAGED_VIEW_ZOOM_100,
    order: 40,
    group: "zoom",
  },
  // ADR 1201 D-12 — the named views, after 100 % (which they never
  // redefine) and before the fits.
  {
    path: "View/Actual size",
    command: PAGED_VIEW_ACTUAL_SIZE,
    order: 41,
    group: "zoom",
  },
  {
    path: "View/Calibrated size",
    command: PAGED_VIEW_CALIBRATED_SIZE,
    order: 41.5,
    group: "zoom",
  },
  {
    path: "View/Calibrate screen size…",
    command: PAGED_VIEW_CALIBRATE_SCREEN,
    order: 51,
    group: "zoom",
  },
  // InDesign's View menu order: the three fits, then the whole
  // document (its "Entire pasteboard").
  {
    path: "View/Fit page in window",
    command: PAGED_VIEW_FIT_PAGE,
    order: 42,
    group: "zoom",
  },
  {
    path: "View/Fit spread in window",
    command: PAGED_VIEW_FIT_SPREAD,
    order: 44,
    group: "zoom",
  },
  {
    path: "View/Fit selection in window",
    command: PAGED_VIEW_FIT_SELECTION,
    order: 46,
    group: "zoom",
  },
  {
    path: "View/Fit document",
    command: PAGED_VIEW_ZOOM_FIT,
    order: 50,
    group: "zoom",
  },
  // Layout ▸ the page keys, as InDesign's Layout menu lists them.
  {
    path: "Layout/First page",
    command: PAGED_VIEW_FIRST_PAGE,
    order: 20,
    group: "navigate",
  },
  {
    path: "Layout/Previous page",
    command: PAGED_VIEW_PREVIOUS_PAGE,
    order: 21,
    group: "navigate",
  },
  {
    path: "Layout/Next page",
    command: PAGED_VIEW_NEXT_PAGE,
    order: 22,
    group: "navigate",
  },
  {
    path: "Layout/Last page",
    command: PAGED_VIEW_LAST_PAGE,
    order: 23,
    group: "navigate",
  },
  // InDesign's Layout ▸ Go Back / Go Forward, after the page keys.
  {
    path: "Layout/Go back",
    command: PAGED_VIEW_NAVIGATE_BACK,
    order: 24,
    group: "navigate",
  },
  {
    path: "Layout/Go forward",
    command: PAGED_VIEW_NAVIGATE_FORWARD,
    order: 25,
    group: "navigate",
  },
  // View ▸ Show text threads moved into View ▸ Editing aids ▸ Text threads
  // (view-commands.ts; editor ADR "Editing aids and Proof view"), the
  // same command and toggle.
  {
    path: "View/Snap to points",
    command: PAGED_VIEW_TOGGLE_SNAP_TO_POINTS,
    checked: (paged) => getViewToggle(scopeOf(paged), "snapToPoints"),
    order: 70,
    group: "extras",
  },
  {
    path: "View/Show heading anchors",
    command: PAGED_VIEW_TOGGLE_HEADING_ANCHORS,
    checked: (paged) => getViewToggle(scopeOf(paged), "headingAnchors"),
    order: 65,
    group: "extras",
  },
  // View ▸ Show data markers moved into View ▸ Editing aids ▸ Data
  // bindings (view-commands.ts; data ADR 566), the same command and toggle.
  {
    path: "View/Show issue markers",
    command: PAGED_VIEW_TOGGLE_ISSUE_MARKERS,
    checked: (paged) => getViewToggle(scopeOf(paged), "issueMarkers"),
    order: 67,
    group: "extras",
  },
  {
    path: "View/X-Ray",
    command: PAGED_VIEW_TOGGLE_XRAY,
    checked: (paged) => getViewToggle(scopeOf(paged), "xray"),
    order: 68,
    group: "extras",
  },
  {
    path: "View/Typography debugger",
    command: PAGED_VIEW_TOGGLE_TYPOGRAPHY,
    checked: (paged) => getViewToggle(scopeOf(paged), "typography"),
    order: 69,
    group: "extras",
  },
];

export const VIEW_KEYBINDINGS: KeybindingContribution[] = [
  { key: "cmd+=", command: PAGED_VIEW_ZOOM_IN },
  { key: "ctrl+=", command: PAGED_VIEW_ZOOM_IN },
  // The plus key itself: unshifted on a German keyboard (where "=" is
  // Shift+0), and what Cmd+Shift+= types elsewhere when nothing else is
  // bound there.
  { key: "cmd+plus", command: PAGED_VIEW_ZOOM_IN },
  { key: "ctrl+plus", command: PAGED_VIEW_ZOOM_IN },
  { key: "cmd+-", command: PAGED_VIEW_ZOOM_OUT },
  { key: "ctrl+-", command: PAGED_VIEW_ZOOM_OUT },
  // Fit and 100 % (F-16, SH-9). They lived in a canvas hook, so the View
  // menu showed no chord and a bundle could neither see nor rebind them.
  // InDesign's chords (F-31, ADR 257): Cmd+0 fits the PAGE, Alt+Cmd+0 the
  // spread, Alt+Cmd+= the selection; the whole document takes the chord
  // InDesign gives its pasteboard view.
  { key: "cmd+0", command: PAGED_VIEW_FIT_PAGE },
  { key: "ctrl+0", command: PAGED_VIEW_FIT_PAGE },
  { key: "alt+cmd+0", command: PAGED_VIEW_FIT_SPREAD },
  { key: "alt+ctrl+0", command: PAGED_VIEW_FIT_SPREAD },
  { key: "alt+cmd+=", command: PAGED_VIEW_FIT_SELECTION },
  { key: "alt+ctrl+=", command: PAGED_VIEW_FIT_SELECTION },
  { key: "alt+shift+cmd+0", command: PAGED_VIEW_ZOOM_FIT },
  { key: "alt+shift+ctrl+0", command: PAGED_VIEW_ZOOM_FIT },
  { key: "cmd+1", command: PAGED_VIEW_ZOOM_100 },
  { key: "ctrl+1", command: PAGED_VIEW_ZOOM_100 },
  // The page keys (F-16): they lived in a canvas hook too. A text caret
  // keeps Home and End (useTextEditing consumes them first, in capture).
  { key: "home", command: PAGED_VIEW_FIRST_PAGE },
  { key: "pageup", command: PAGED_VIEW_PREVIOUS_PAGE },
  { key: "pagedown", command: PAGED_VIEW_NEXT_PAGE },
  { key: "end", command: PAGED_VIEW_LAST_PAGE },
  // Go back / Go forward (UXI-CAM-016): InDesign's Layout ▸ Go Back and
  // Go Forward chords, Cmd/Ctrl+PageUp and PageDown (on a Mac keyboard
  // without page keys, Fn+Cmd+↑ / ↓). None was taken: the bare page keys
  // page, Alt+← / → is tracking in text and Cmd+[ / ] is Arrange
  // (test/unit/keybindings.test.ts).
  { key: "cmd+pageup", command: PAGED_VIEW_NAVIGATE_BACK },
  { key: "ctrl+pageup", command: PAGED_VIEW_NAVIGATE_BACK },
  { key: "cmd+pagedown", command: PAGED_VIEW_NAVIGATE_FORWARD },
  { key: "ctrl+pagedown", command: PAGED_VIEW_NAVIGATE_FORWARD },
];
