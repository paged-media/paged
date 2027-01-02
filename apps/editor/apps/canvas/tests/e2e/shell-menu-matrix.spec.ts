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

// The menu bar, registry-driven, in the running editor:
//
//   · INVENTORY — the host menu items the editor registers are exactly
//     the list below; a new item fails here until it is added (and so
//     covered by every test of this file);
//   · ENABLEMENT MATRIX — in each edit context (no document, a document,
//     each selection kind, a caret, inside a plugin frame, each workflow
//     mode) every rendered row's enabled/disabled state is what the
//     registry's `when` says for the live editor, and the product rules
//     hold (insert needs a document, object verbs refuse inside a frame,
//     a seam never enables);
//   · DISPATCH — clicking an enabled row runs exactly its command
//     (recorded, so a file picker or a download does not interfere);
//   · the two derived families, Window ▸ … and Plugins ▸ …, member by
//     member from the live registry.
//
// UX F-14 (object commands enabled with nothing selected) is SH-8, fixed
// (ADR 249); the View toggles' checked state is SH-4, fixed.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { covers } from "@paged-media/test-kit";

import { aiServiceIsThere } from "../ai-fixtures";
import {
  SHELL,
  clickMenuRow,
  domPathOf,
  enterVectorGraphic,
  isPluginCommand,
  liveMenu,
  menuFamily,
  menuRow,
  modes,
  openShell,
  readMenuBar,
  recordCommands,
  select,
  setCaret,
  setMode,
  type MenuRow,
} from "./harness/shell-surface";
import { REPO_ROOT } from "./harness/fixtures";
import { menus } from "../drivers";

const HOST_MENU = [
  "Help/Documentation",
  "Help/IDML format reference",
  "Help/Report an issue…",
  "Help/About Paged…",
  "Help/Copy version details",
  "Help/Guides/Scripting the editor",
  "Help/Guides/Templates and fields",
  "Help/Guides/Built-in modules",
  "Help/Diagnostics/Journal",
  "Help/Diagnostics/Activity and errors",
  "File/Open by format/PDF…",
  "File/Save",
  "File/Export IDML copy…",
  "File/Export center",
  "Edit/Settings/Customize quick controls",
  "Edit/Settings/Shortcuts",
  "Edit/Settings/Document setup",
  "Edit/Undo",
  "Edit/Redo",
  "Edit/History",
  "Edit/Cut",
  "Edit/Copy",
  "Edit/Paste",
  "Edit/Paste in place",
  "Edit/Duplicate",
  "View/Zoom in",
  "View/Zoom out",
  "View/100%",
  "View/Fit document",
  "View/Fit page",
  "View/Fit spread",
  "View/Fit selection",
  "Layout/First page",
  "Layout/Previous page",
  "Layout/Next page",
  "Layout/Last page",
  "View/Editing aids/Text threads",
  "View/Grids and snapping/Snap to points",
  "View/Editing aids/Show heading anchors",
  // Editor ADR 1223.
  "View/Editing aids/Show issue markers",
  // Editor ADRs 1237, 1238.
  "View/Diagnostics/X-Ray",
  "View/Diagnostics/Typography debugger",
  // Editor ADR 287.
  "View/Preview options/Outline view",
  "View/Preview options/Overprint preview",
  "View/Preview options/Pixel preview",
  "View/Rotate view/15° clockwise",
  "View/Rotate view/15° counterclockwise",
  "View/Rotate view/Reset rotation",
  "View/Grids and snapping/Smart guides",
  "View/Grids and snapping/Show grid",
  "View/Grids and snapping/Snap to grid",
  "View/Grids and snapping/Show pixel grid",
  "View/Grids and snapping/Snap to pixel",
  "View/Grids and snapping/Guides and grid preferences…",
  "Edit/Select all",
  "Edit/Find…",
  "Edit/Find and replace…",
  "Edit/Find next",
  "Edit/Find previous",
  "Layout/Go to page…",
  // Editor ADR 290 — the ML service's Models settings page.
  "Edit/Settings/Models…",
  // ADR 1201 D-03 — the opt-in "Tab hides panels (InDesign)", and (amended)
  // the dialog that chooses the panel-hide chord.
  "Edit/Settings/Tab hides panels (InDesign)",
  "Edit/Settings/Panel-hide shortcut…",
  // Direct Layout ST — the settings directory.
  "Edit/Settings/All settings…",
  // Editor ADRs 1208 and 1209 — the workspace's switch, the density
  // presets and the Focus workspace.
  "Edit/Settings/Adapt the workspace to the window",
  "Edit/Settings/Interface density/Comfortable",
  "Edit/Settings/Interface density/Professional",
  "Edit/Settings/Interface density/Compact",
  // Editor ADR 1248 DL-D4 — the theme preference.
  "Edit/Settings/Appearance/As the system",
  "Edit/Settings/Appearance/Light",
  "Edit/Settings/Appearance/Dark",
  // Editor ADR 1231 — the contrast preference.
  "Edit/Settings/Contrast/As the system",
  "Edit/Settings/Contrast/Standard",
  "Edit/Settings/Contrast/High",
  // Track IC's modifier hints (IC10): the setting that keeps the strip.
  "Edit/Settings/Keep modifier hints visible",
  // Editor ADR 1230 — the object tree, from the canvas.
  "View/Go to object tree",
  "View/Focus workspace",
  "View/Focus workspace options…",
  // Editor ADR 1251 — the named workspaces, the panel picker and the docks.
  "Window/Workspace/Design",
  "Window/Workspace/Content",
  "Window/Workspace/Check",
  "Window/Workspace/Data layout",
  "Window/Workspace/Export",
  "Window/Workspace/Save workspace as…",
  "Window/Workspace/Rename workspace…",
  "Window/Workspace/Delete workspace",
  "Window/Workspace/Undo workspace change",
  "Window/Workspace/Redo workspace change",
  "Window/Workspace/Move panel…",
  "Window/Reset current workspace…",
  "Window/Find panel…",
  // Editor ADR 1250 — several documents in one editor.
  "Window/Documents/Next document",
  "Window/Documents/Previous document",
  // Editor ADR 1211 — the named views beside 100 %, the calibration, and
  // Back / Forward through the navigation history.
  "View/Physical size/Standard size",
  "View/Physical size/Print size",
  "View/Physical size/Calibrate screen…",
  "Layout/Back to previous view",
  "Layout/Forward to next view",
  // Editor ADR "Editing aids and Proof view".
  "View/Proof view",
  "View/Editing aids/Frame edges",
  "View/Editing aids/Margins and columns",
  "View/Editing aids/Ruler guides",
  "View/Editing aids/Baseline grid",
  "View/Editing aids/Overset markers",
  "View/Editing aids/Hidden characters",
  "View/Editing aids/Nonprinting items",
  "View/Editing aids/Data bindings",
  // Editor ADR 1233 — the design constraints.
  "View/Editing aids/Design constraints",
  "Object/Constraints/Add constraint…",
  "Object/Arrange/Bring to front",
  "Object/Arrange/Bring forward",
  "Object/Arrange/Send backward",
  "Object/Arrange/Send to back",
  "Object/Align",
  "Object/Frame fitting",
  "Object/Text wrap",
  "Object/Group",
  "Object/Ungroup",
  "Object/Select/Select parent group",
  // Editor ADR 1230 — the selection cycle through overlapping objects.
  "Object/Select/Select next object below",
  "Object/Select/Select next object above",
  "Object/Transform/Nudge left",
  "Object/Transform/Nudge right",
  "Object/Transform/Nudge up",
  "Object/Transform/Nudge down",
  "Object/Delete",
  "Object/Masks/Clipping mask/Make",
  "Object/Masks/Clipping mask/Release",
  "Object/Masks/Clipping mask/Edit contents",
  "Object/Lock",
  "Object/Unlock all on spread",
  "Object/Hide",
  "Object/Show all on spread",
  "Help/Keyboard shortcuts",
  "Insert/Text frame",
  "Insert/Rectangle",
  "Insert/Ellipse",
  "Insert/Line",
  "Insert/Table…",
  "Insert/More shapes/Star…",
  "Insert/Fields and data/Barcode…",
  "File/Place image…",
  "Insert/Place image…",
  "Layout/Add page",
  "Layout/Append page",
  "Layout/Delete pages…",
  "File/Automate/Run document command…",
  "Insert/Fields and data/Field…",
  "Insert/Links and references/Hyperlink…",
  "Insert/Story elements/Anchored frame…",
  "Type/Set field value…",
  "Object/Paths/Path/Insert point…",
  "Object/Paths/Path/Remove point…",
  "Object/Paths/Path/Move point…",
  "Object/Paths/Path/Close path",
  "Object/Paths/Path/Join paths",
  "Object/Paths/Path/Outline stroke…",
  "Object/Paths/Path/Offset path…",
  "Object/Paths/Pathfinder/Unite",
  "Object/Paths/Pathfinder/Subtract",
  "Object/Paths/Pathfinder/Intersect",
  "Object/Paths/Pathfinder/Exclude",
  "Object/Paths/Pathfinder/Divide",
  "Object/Paths/Pathfinder/Trim",
  "Object/Paths/Pathfinder/Merge",
  "Object/Paths/Pathfinder/Crop",
  "Object/Paths/Pathfinder/Outline",
  "Object/Paths/Pathfinder/Minus back",
  "Object/Paths/Pathfinder/Keep or remove faces…",
  "Object/Paths/Type on a path/Attach…",
  "Object/Paths/Type on a path/Detach",
  "Object/Paths/Corners/Rounded",
  "Object/Paths/Corners/Inverse rounded",
  "Object/Paths/Corners/Bevel",
  "Object/Paths/Corners/Fancy",
  "Object/Paths/Corners/None",
  "Object/Appearance/Add fill",
  "Object/Appearance/Add stroke",
  "Object/Appearance/Clear appearance",
  "Object/Paths/Stroke/Dashes…",
  "Object/Masks/Opacity mask/Make…",
  "Object/Masks/Opacity mask/Release",
  "Object/Transform/Step and repeat…",
  "Layout/Move pages…",
  "Layout/New master…",
  "Layout/Master pages",
  "Layout/Document setup",
  "Object/Effects/Global light…",
  "File/Open as template…",
  "File/New document…",
  "File/New from a brief…",
  "File/Open recent…",
  "File/Close",
  "File/Automate/Batch…",
  // Direct Layout 13.11 — Save a working copy; 13.22 — Package for
  // handoff, at chapter 33's address.
  "File/Save a copy…",
  "File/Print…",
  "File/Package for handoff…",
  // Direct Layout 18.05 — the document's own settings in one dialog.
  "File/Publication setup…",
  "Layout/Margins and columns",
  "Layout/Ruler guides",
  "Layout/Create guides…",
  "Layout/Numbering and sections",
  "Type/Character",
  "Type/Paragraph",
  "Type/Tabs",
  "Type/Bullets and numbering",
  "Type/Paragraph styles",
  "Type/Character styles",
  "Type/Clear local overrides",
  "Type/Glyphs",
  "Type/Text variables",
  // The reference inserts (paged.insert.*, editor ADR 315).
  "Insert/Story elements/Footnote",
  "Insert/Story elements/Endnote",
  "Insert/Links and references/Bookmark…",
  "Insert/Links and references/Cross-reference…",
  "Insert/Links and references/New index entry…",
  // The text-format verbs (paged.text.*, 1867d9152).
  "Type/Character formatting/Bold",
  "Type/Character formatting/Italic",
  "Type/Character formatting/Underline",
  "Type/Character formatting/Strikethrough",
  "Type/Character formatting/Subscript",
  "Type/Character formatting/Superscript",
  "Type/Character formatting/All caps",
  "Type/Character formatting/Small caps",
  "Type/Character formatting/Increase font size",
  "Type/Character formatting/Decrease font size",
  "Type/Paragraph formatting/Align left",
  "Type/Paragraph formatting/Align center",
  "Type/Paragraph formatting/Align right",
  "Type/Paragraph formatting/Justify",
  "Type/Paragraph formatting/Increase indent",
  "Type/Paragraph formatting/Decrease indent",
  "Type/Paragraph formatting/Line spacing 1",
  "Type/Paragraph formatting/Line spacing 1.5",
  "Type/Paragraph formatting/Line spacing 2",
  "Type/Paragraph formatting/Increase leading",
  "Type/Paragraph formatting/Decrease leading",
  "Type/Character formatting/Increase tracking",
  "Type/Character formatting/Decrease tracking",
  "Object/Transform/Transform each…",
  "Object/Transform/Reflect horizontally",
  "Object/Transform/Reflect vertically",
  "Object/Transform/Reflect…",
  "Object/Transform/Transform again",
  // Editor ADR 1230 — the keyboard's rotate and scale steps.
  "Object/Transform/Rotate 90° clockwise",
  "Object/Transform/Rotate 90° counterclockwise",
  "Object/Transform/Rotate 15° clockwise",
  "Object/Transform/Rotate 15° counterclockwise",
  "Object/Transform/Scale up 10%",
  "Object/Transform/Scale down 10%",
  "Object/Effects/Effects…",
  "Object/Effects/Picture adjustments…",
  "File/Open…",
  "File/Export PDF…",
  "File/Import artwork/SVG…",
  "File/Other formats/SVG page…",
  "File/Other formats/SVG selection…",
  "File/Other formats/Asset export…",
  "Object/Collect for export/As single asset",
  "Object/Collect for export/As multiple assets",
  "Help/Search commands…",
  "Data/Data workspace…",
  // Editor ADR 309 — the Transparency and Appearance panels beside Effects….
  "Object/Effects/Transparency…",
  "Object/Appearance/Appearance…",
  // …and Object ▸ Effects ▸ <group> ▸ <effect>, one row per kind core's
  // catalog describes (EFFECT_ROWS below).
] as const;

/** The Effect menu's rows: one per core effect kind (effect-menu.ts). */
const EFFECT_ROWS: readonly string[] = (
  JSON.parse(
    readFileSync(
      join(
        REPO_ROOT,
        "../../platform/extensions/packages/plugin-api/src/catalog.json",
      ),
      "utf8",
    ),
  ) as {
    effectKinds: Array<{
      title: string;
      category: string;
      strokeStyle?: boolean;
      indesign: boolean;
      vector?: boolean;
      params: unknown[];
    }>;
  }
).effectKinds
  // The stroke styles (engine ADR 1053) have no Effect menu row, nor has a
  // kind without parameters to set (effect-stack.ts `offered`: a layer
  // style's pattern overlay, engine ADR 1099).
  .filter(
    (k) =>
      !k.strokeStyle &&
      (k.indesign || k.vector === true || k.params.length > 0),
  )
  .map(
    (k) =>
      `Object/Effects/${
        (
          {
            stylize: "Stylize",
            blur: "Blur",
            noise: "Noise",
            color: "Color",
            distortAndTransform: "Distort & Transform",
            path: "Path",
            pathfinder: "Pathfinder",
            warp: "Warp",
            convertToShape: "Convert to Shape",
            rasterize: "Rasterize",
          } as Record<string, string>
        )[k.category] ?? k.category
      }/${k.title}`,
  );

const HOST_TOPS = [
  "File",
  "Edit",
  "Insert",
  "Object",
  "Type",
  "Layout",
  "View",
  "Help",
] as const;

/** Rows none of the dispatch contexts (one document, the workspace as it
 *  came) can enable, and where each is run instead. */
const ENABLED_ELSEWHERE: Readonly<Record<string, string>> = {
  // A second open document.
  "Window/Documents/Next document": "documents.dom.test.tsx",
  "Window/Documents/Previous document": "documents.dom.test.tsx",
  // A workspace the user saved, and a change of the arrangement.
  "Window/Workspace/Rename workspace…": "direct-layout-workspaces.dom.test.tsx",
  "Window/Workspace/Delete workspace": "direct-layout-workspaces.dom.test.tsx",
  "Window/Workspace/Undo workspace change":
    "direct-layout-docking.dom.test.tsx",
  "Window/Workspace/Redo workspace change":
    "direct-layout-docking.dom.test.tsx",
};

/** The unit a row is dispatched in: Object ▸ Effects ▸ <group> rows are most
 *  of the bar and one test each, the rows of each other Object submenu are a
 *  test each too, and every other row goes with its top menu. */
const unitOf = (path: string) => {
  const seg = path.split("/");
  if (seg[0] === "Object" && seg[1] === "Effects" && seg.length >= 4)
    return seg.slice(0, 3).join("/");
  if (seg[0] === "Object" && seg.length >= 3) return seg.slice(0, 2).join("/");
  return seg[0];
};

/** Every unit the registered host rows fall in (the inventory test holds the
 *  live rows to these lists, so none is left out). */
const DISPATCH_UNITS: readonly string[] = [
  ...new Set([...HOST_MENU, ...EFFECT_ROWS].map(unitOf)),
];

const hostRows = (rows: MenuRow[]) =>
  rows.filter((r) => !isPluginCommand(r.command) && menuFamily(r) === null);

interface Context {
  name: string;
  doc: boolean;
  setup(page: Page): Promise<void>;
}

const CONTEXTS: Context[] = [
  { name: "no document", doc: false, setup: async () => {} },
  {
    name: "a document, nothing selected",
    doc: true,
    setup: (p) => select(p, []),
  },
  {
    name: "a frame selected",
    doc: true,
    setup: (p) => select(p, [SHELL.frame]),
  },
  {
    name: "a group selected",
    doc: true,
    setup: (p) => select(p, [SHELL.group]),
  },
  {
    name: "two items selected",
    doc: true,
    setup: (p) => select(p, [SHELL.frame, SHELL.poly]),
  },
  {
    name: "a text frame selected",
    doc: true,
    setup: (p) => select(p, [SHELL.text]),
  },
  {
    name: "a text caret",
    doc: true,
    setup: async (p) => {
      await select(p, [SHELL.text]);
      await setCaret(p);
    },
  },
  {
    name: "inside a plugin frame (vectorGraphic)",
    doc: true,
    setup: enterVectorGraphic,
  },
];

/** The rendered row for every host registry row, and the registry's
 *  verdict beside the bar's. */
async function matrixRow(page: Page) {
  const model = hostRows(await liveMenu(page));
  const dom = await readMenuBar(page, HOST_TOPS);
  // Host rows of a context menu (Data) live in Plugins ▸ <name>, and the
  // workspace's and the documents' stand among the panels of Window: walked
  // one by one, not by reading every submenu there.
  for (const row of model) {
    const at = domPathOf(row);
    if (!/^(Plugins|Window)\//.test(at) || dom.has(at)) continue;
    const found = await menuRow(page, at);
    if (found)
      dom.set(at, { path: at, disabled: found.disabled, kind: "item" });
  }
  return model.map((row) => {
    const at = domPathOf(row);
    const rendered = dom.get(at);
    return {
      path: row.path,
      at,
      rendered: rendered !== undefined,
      registryEnabled: row.enabled,
      barEnabled: rendered ? !rendered.disabled : null,
      seam: row.seam,
      kind: row.kind,
    };
  });
}

const enabledOf = (rows: Awaited<ReturnType<typeof matrixRow>>) =>
  new Map(rows.map((r) => [r.path, r.barEnabled]));

test.describe("the host menu bar", () => {
  test("inventory: the host items registered are exactly this spec's list", async ({
    page,
  }) => {
    await openShell(page, { doc: true });
    const live = hostRows(await liveMenu(page)).map((r) => r.path);
    expect([...live].sort()).toEqual([...HOST_MENU, ...EFFECT_ROWS].sort());
    // The dispatch tests run per top-level menu: none may be left out.
    for (const row of hostRows(await liveMenu(page)))
      expect(DISPATCH_UNITS).toContain(unitOf(row.path));
  });

  for (const ctx of CONTEXTS) {
    test(`enablement matches each item's when: ${ctx.name}`, async ({
      page,
    }) => {
      covers(
        "menu:Help/Documentation",
        "menu:Help/IDML format reference",
        "menu:Help/Report an issue…",
        "menu:Help/About Paged…",
        "menu:Help/Copy version details",
        "menu:Help/Guides/Scripting the editor",
        "menu:Help/Guides/Templates and fields",
        "menu:Help/Guides/Built-in modules",
        "menu:Help/Diagnostics/Journal",
        "menu:Help/Diagnostics/Activity and errors",
        "menu:File/Open by format/PDF…",
        "menu:File/Save",
        "menu:File/Export IDML copy…",
        "menu:File/Export center",
        "menu:Edit/Settings/Customize quick controls",
        "menu:Edit/Settings/Shortcuts",
        "menu:Edit/Settings/Document setup",
        "menu:Edit/Undo",
        "menu:Edit/Redo",
        "menu:View/Zoom in",
        "menu:View/Zoom out",
        "menu:View/100%",
        "menu:View/Fit document",
        "menu:View/Fit page",
        "menu:View/Fit spread",
        "menu:View/Fit selection",
        "menu:Layout/First page",
        "menu:Layout/Previous page",
        "menu:Layout/Next page",
        "menu:Layout/Last page",
        "menu:View/Editing aids/Text threads",
        "menu:View/Grids and snapping/Snap to points",
        "menu:View/Editing aids/Show heading anchors",
        "menu:Edit/Select all",
        "menu:Edit/Find…",
        "menu:Edit/Find and replace…",
        "menu:Edit/Find next",
        "menu:Edit/Find previous",
        "menu:Layout/Go to page…",
        "menu:Object/Arrange/Bring to front",
        "menu:Object/Arrange/Bring forward",
        "menu:Object/Arrange/Send backward",
        "menu:Object/Arrange/Send to back",
        "menu:Object/Align",
        "menu:Object/Frame fitting",
        "menu:Object/Text wrap",
        "menu:Object/Group",
        "menu:Object/Ungroup",
        "menu:Object/Select/Select parent group",
        "menu:Object/Transform/Nudge left",
        "menu:Object/Transform/Nudge right",
        "menu:Object/Transform/Nudge up",
        "menu:Object/Transform/Nudge down",
        "menu:Object/Delete",
        "menu:Object/Masks/Clipping mask/Make",
        "menu:Object/Masks/Clipping mask/Release",
        "menu:Object/Masks/Clipping mask/Edit contents",
        "menu:Object/Lock",
        "menu:Object/Unlock all on spread",
        "menu:Object/Hide",
        "menu:Object/Show all on spread",
        "menu:Help/Keyboard shortcuts",
        "menu:Insert/Text frame",
        "menu:Insert/Rectangle",
        "menu:Insert/Ellipse",
        "menu:Insert/Line",
        "menu:Insert/Table…",
        "menu:Insert/More shapes/Star…",
        "menu:Insert/Fields and data/Barcode…",
        "menu:File/Place image…",
        "menu:Insert/Place image…",
        "menu:Layout/Add page",
        "menu:Layout/Append page",
        "menu:Layout/Delete pages…",
        "menu:File/Automate/Run document command…",
        "menu:Insert/Fields and data/Field…",
        "menu:Insert/Links and references/Hyperlink…",
        "menu:Insert/Story elements/Anchored frame…",
        "menu:Type/Set field value…",
        "menu:Object/Paths/Path/Insert point…",
        "menu:Object/Paths/Path/Remove point…",
        "menu:Object/Paths/Path/Move point…",
        "menu:Object/Paths/Path/Close path",
        "menu:Object/Paths/Path/Join paths",
        "menu:Object/Paths/Path/Outline stroke…",
        "menu:Object/Paths/Path/Offset path…",
        "menu:Object/Paths/Pathfinder/Unite",
        "menu:Object/Paths/Pathfinder/Subtract",
        "menu:Object/Paths/Pathfinder/Intersect",
        "menu:Object/Paths/Pathfinder/Exclude",
        "menu:Object/Paths/Pathfinder/Divide",
        "menu:Object/Paths/Pathfinder/Trim",
        "menu:Object/Paths/Pathfinder/Merge",
        "menu:Object/Paths/Pathfinder/Crop",
        "menu:Object/Paths/Pathfinder/Outline",
        "menu:Object/Paths/Pathfinder/Minus back",
        "menu:Object/Paths/Pathfinder/Keep or remove faces…",
        "menu:Object/Paths/Type on a path/Attach…",
        "menu:Object/Paths/Type on a path/Detach",
        "menu:Object/Paths/Corners/Rounded",
        "menu:Object/Paths/Corners/Inverse rounded",
        "menu:Object/Paths/Corners/Bevel",
        "menu:Object/Paths/Corners/Fancy",
        "menu:Object/Paths/Corners/None",
        "menu:Object/Appearance/Add fill",
        "menu:Object/Appearance/Add stroke",
        "menu:Object/Appearance/Clear appearance",
        "menu:Object/Paths/Stroke/Dashes…",
        "menu:Object/Masks/Opacity mask/Make…",
        "menu:Object/Masks/Opacity mask/Release",
        "menu:Object/Transform/Step and repeat…",
        "menu:Layout/Move pages…",
        "menu:Layout/New master…",
        "menu:Layout/Master pages",
        "menu:Layout/Document setup",
        "menu:Object/Effects/Global light…",
        "menu:File/Open as template…",
        "menu:File/New document…",
        "menu:File/New from a brief…",
        "menu:File/Open recent…",
        "menu:View/Editing aids/Show issue markers",
        "menu:View/Diagnostics/X-Ray",
        "menu:View/Diagnostics/Typography debugger",
        "menu:File/Close",
        "menu:File/Save a copy…",
        "menu:File/Print…",
        "menu:File/Package for handoff…",
        "menu:File/Publication setup…",
        "menu:Layout/Margins and columns",
        "menu:Layout/Ruler guides",
        "menu:Layout/Create guides…",
        "menu:Layout/Numbering and sections",
        "menu:Type/Character",
        "menu:Type/Paragraph",
        "menu:Type/Tabs",
        "menu:Type/Bullets and numbering",
        "menu:Type/Paragraph styles",
        "menu:Type/Character styles",
        "menu:Type/Clear local overrides",
        "menu:Type/Glyphs",
        "menu:Type/Text variables",
        "menu:Insert/Story elements/Footnote",
        "menu:Insert/Story elements/Endnote",
        "menu:Insert/Links and references/Bookmark…",
        "menu:Insert/Links and references/Cross-reference…",
        "menu:Insert/Links and references/New index entry…",
        "menu:Type/Character formatting/Bold",
        "menu:Type/Character formatting/Italic",
        "menu:Type/Character formatting/Underline",
        "menu:Type/Character formatting/Strikethrough",
        "menu:Type/Character formatting/Subscript",
        "menu:Type/Character formatting/Superscript",
        "menu:Type/Character formatting/All caps",
        "menu:Type/Character formatting/Small caps",
        "menu:Type/Character formatting/Increase font size",
        "menu:Type/Character formatting/Decrease font size",
        "menu:Type/Paragraph formatting/Align left",
        "menu:Type/Paragraph formatting/Align center",
        "menu:Type/Paragraph formatting/Align right",
        "menu:Type/Paragraph formatting/Justify",
        "menu:Type/Paragraph formatting/Bullets",
        "menu:Type/Paragraph formatting/Numbering",
        "menu:Type/Paragraph formatting/Increase indent",
        "menu:Type/Paragraph formatting/Decrease indent",
        "menu:Type/Paragraph formatting/Line spacing 1",
        "menu:Type/Paragraph formatting/Line spacing 1.5",
        "menu:Type/Paragraph formatting/Line spacing 2",
        "menu:Type/Paragraph formatting/Increase leading",
        "menu:Type/Paragraph formatting/Decrease leading",
        "menu:Type/Character formatting/Increase tracking",
        "menu:Type/Character formatting/Decrease tracking",
        "menu:Object/Transform/Transform each…",
        "menu:Object/Transform/Reflect horizontally",
        "menu:Object/Transform/Reflect vertically",
        "menu:Object/Transform/Reflect…",
        "menu:Object/Transform/Transform again",
        "menu:Object/Effects/Effects…",
        "menu:File/Open…",
        "menu:File/Export PDF…",
        "menu:Help/Search commands…",
        "menu:Data/Data workspace…",
      );
      await openShell(page, { doc: ctx.doc });
      await ctx.setup(page);
      const rows = await matrixRow(page);
      // Every registered host item is on the bar, where the model puts it.
      expect(rows.filter((r) => !r.rendered).map((r) => r.at)).toEqual([]);
      // The bar renders exactly the registry's verdict for the live editor.
      expect(
        rows
          .filter((r) => r.barEnabled !== r.registryEnabled)
          .map(
            (r) => `${r.path}: bar ${r.barEnabled}, when ${r.registryEnabled}`,
          ),
      ).toEqual([]);
      // Seams and labels never enable.
      expect(
        rows.filter((r) => (r.seam || r.kind === "label") && r.barEnabled),
      ).toEqual([]);

      // The product rules, per context.
      const on = enabledOf(rows);
      const needsDocument = [
        "Insert/Text frame",
        "Insert/Rectangle",
        "Insert/Ellipse",
        "Insert/Line",
        "Insert/Table…",
        "Insert/More shapes/Star…",
        "Insert/Fields and data/Barcode…",
        "File/Place image…",
        "Layout/Add page",
        "Layout/Append page",
        "Layout/Delete pages…",
        "Edit/Select all",
      ];
      const objectVerbs = [
        "Object/Arrange/Bring to front",
        "Object/Arrange/Bring forward",
        "Object/Arrange/Send backward",
        "Object/Arrange/Send to back",
        "Object/Group",
        "Object/Ungroup",
        "Object/Select/Select parent group",
        "Object/Transform/Nudge left",
        "Object/Transform/Nudge right",
        "Object/Transform/Nudge up",
        "Object/Transform/Nudge down",
        "Object/Delete",
        "Object/Masks/Clipping mask/Make",
        "Object/Masks/Clipping mask/Release",
        "Object/Masks/Clipping mask/Edit contents",
        "Object/Lock",
        "Object/Unlock all on spread",
        "Object/Hide",
        "Object/Show all on spread",
      ];
      if (!ctx.doc) {
        for (const p of needsDocument)
          expect({ p, on: on.get(p) }).toEqual({ p, on: false });
      } else if (ctx.name.startsWith("inside")) {
        for (const p of [...needsDocument, ...objectVerbs])
          expect({ p, on: on.get(p) }).toEqual({ p, on: false });
      } else {
        for (const p of needsDocument)
          expect({ p, on: on.get(p) }).toEqual({ p, on: true });
      }
      if (ctx.name === "a text caret") {
        // Delete and nudge act on the object; with a caret their keys are
        // the text's, and the menu greys where the keys go quiet.
        for (const p of [
          "Object/Delete",
          "Object/Transform/Nudge left",
          "Object/Transform/Nudge right",
          "Object/Transform/Nudge up",
          "Object/Transform/Nudge down",
        ])
          expect({ p, on: on.get(p) }).toEqual({ p, on: false });
      }
      // The ever-available items.
      for (const p of [
        "File/Open…",
        "File/New document…",
        "Help/Search commands…",
        "Help/Documentation",
      ])
        expect({ p, on: on.get(p) }).toEqual({ p, on: true });
      // The view's rows need a document to look at.
      expect(on.get("View/Zoom in")).toBe(ctx.doc);
    });
  }

  // Every workspace, in three tests: each walks the whole bar (45 s on the
  // runners), and the six of them in one passed its three minutes.
  const WORKSPACE_PARTS = 3;
  for (let part = 0; part < WORKSPACE_PARTS; part++)
    test(`enablement matches each item's when in every workspace (${part + 1} of ${WORKSPACE_PARTS})`, async ({
      page,
    }) => {
      covers(
        "menu:Help/Documentation",
        "menu:Help/IDML format reference",
        "menu:Help/Report an issue…",
        "menu:Help/About Paged…",
        "menu:Help/Copy version details",
        "menu:Help/Guides/Scripting the editor",
        "menu:Help/Guides/Templates and fields",
        "menu:Help/Guides/Built-in modules",
        "menu:Help/Diagnostics/Journal",
        "menu:Help/Diagnostics/Activity and errors",
        "menu:File/Open by format/PDF…",
        "menu:File/Save",
        "menu:File/Export IDML copy…",
        "menu:File/Export center",
        "menu:Edit/Settings/Customize quick controls",
        "menu:Edit/Settings/Shortcuts",
        "menu:Edit/Settings/Document setup",
        "menu:Edit/Undo",
        "menu:Edit/Redo",
        "menu:View/Zoom in",
        "menu:View/Zoom out",
        "menu:View/100%",
        "menu:View/Fit document",
        "menu:View/Fit page",
        "menu:View/Fit spread",
        "menu:View/Fit selection",
        "menu:Layout/First page",
        "menu:Layout/Previous page",
        "menu:Layout/Next page",
        "menu:Layout/Last page",
        "menu:View/Editing aids/Text threads",
        "menu:View/Grids and snapping/Snap to points",
        "menu:View/Editing aids/Show heading anchors",
        "menu:Edit/Select all",
        "menu:Object/Arrange/Bring to front",
        "menu:Object/Arrange/Bring forward",
        "menu:Object/Arrange/Send backward",
        "menu:Object/Arrange/Send to back",
        "menu:Object/Align",
        "menu:Object/Frame fitting",
        "menu:Object/Text wrap",
        "menu:Object/Group",
        "menu:Object/Ungroup",
        "menu:Object/Select/Select parent group",
        "menu:Object/Transform/Nudge left",
        "menu:Object/Transform/Nudge right",
        "menu:Object/Transform/Nudge up",
        "menu:Object/Transform/Nudge down",
        "menu:Object/Delete",
        "menu:Object/Masks/Clipping mask/Make",
        "menu:Object/Masks/Clipping mask/Release",
        "menu:Object/Masks/Clipping mask/Edit contents",
        "menu:Object/Lock",
        "menu:Object/Unlock all on spread",
        "menu:Object/Hide",
        "menu:Object/Show all on spread",
        "menu:Help/Keyboard shortcuts",
        "menu:Insert/Text frame",
        "menu:Insert/Rectangle",
        "menu:Insert/Ellipse",
        "menu:Insert/Line",
        "menu:Insert/Table…",
        "menu:Insert/More shapes/Star…",
        "menu:Insert/Fields and data/Barcode…",
        "menu:File/Place image…",
        "menu:Insert/Place image…",
        "menu:Layout/Add page",
        "menu:Layout/Append page",
        "menu:Layout/Delete pages…",
        "menu:File/Automate/Run document command…",
        "menu:Insert/Fields and data/Field…",
        "menu:Insert/Links and references/Hyperlink…",
        "menu:Insert/Story elements/Anchored frame…",
        "menu:Type/Set field value…",
        "menu:Object/Paths/Path/Insert point…",
        "menu:Object/Paths/Path/Remove point…",
        "menu:Object/Paths/Path/Move point…",
        "menu:Object/Paths/Path/Close path",
        "menu:Object/Paths/Path/Join paths",
        "menu:Object/Paths/Path/Outline stroke…",
        "menu:Object/Paths/Path/Offset path…",
        "menu:Object/Paths/Pathfinder/Unite",
        "menu:Object/Paths/Pathfinder/Subtract",
        "menu:Object/Paths/Pathfinder/Intersect",
        "menu:Object/Paths/Pathfinder/Exclude",
        "menu:Object/Paths/Pathfinder/Divide",
        "menu:Object/Paths/Pathfinder/Trim",
        "menu:Object/Paths/Pathfinder/Merge",
        "menu:Object/Paths/Pathfinder/Crop",
        "menu:Object/Paths/Pathfinder/Outline",
        "menu:Object/Paths/Pathfinder/Minus back",
        "menu:Object/Paths/Pathfinder/Keep or remove faces…",
        "menu:Object/Paths/Type on a path/Attach…",
        "menu:Object/Paths/Type on a path/Detach",
        "menu:Object/Paths/Corners/Rounded",
        "menu:Object/Paths/Corners/Inverse rounded",
        "menu:Object/Paths/Corners/Bevel",
        "menu:Object/Paths/Corners/Fancy",
        "menu:Object/Paths/Corners/None",
        "menu:Object/Appearance/Add fill",
        "menu:Object/Appearance/Add stroke",
        "menu:Object/Appearance/Clear appearance",
        "menu:Object/Paths/Stroke/Dashes…",
        "menu:Object/Masks/Opacity mask/Make…",
        "menu:Object/Masks/Opacity mask/Release",
        "menu:Object/Transform/Step and repeat…",
        "menu:Layout/Move pages…",
        "menu:Layout/New master…",
        "menu:Layout/Master pages",
        "menu:Layout/Document setup",
        "menu:Object/Effects/Global light…",
        "menu:File/Open as template…",
        "menu:File/New document…",
        "menu:File/New from a brief…",
        "menu:File/Open recent…",
        "menu:View/Editing aids/Show issue markers",
        "menu:View/Diagnostics/X-Ray",
        "menu:View/Diagnostics/Typography debugger",
        "menu:File/Close",
        "menu:File/Save a copy…",
        "menu:File/Print…",
        "menu:File/Package for handoff…",
        "menu:File/Publication setup…",
        "menu:Layout/Margins and columns",
        "menu:Layout/Ruler guides",
        "menu:Layout/Create guides…",
        "menu:Layout/Numbering and sections",
        "menu:Type/Character",
        "menu:Type/Paragraph",
        "menu:Type/Tabs",
        "menu:Type/Bullets and numbering",
        "menu:Type/Paragraph styles",
        "menu:Type/Character styles",
        "menu:Type/Clear local overrides",
        "menu:Type/Glyphs",
        "menu:Type/Text variables",
        "menu:Insert/Story elements/Footnote",
        "menu:Insert/Story elements/Endnote",
        "menu:Insert/Links and references/Bookmark…",
        "menu:Insert/Links and references/Cross-reference…",
        "menu:Insert/Links and references/New index entry…",
        "menu:Type/Character formatting/Bold",
        "menu:Type/Character formatting/Italic",
        "menu:Type/Character formatting/Underline",
        "menu:Type/Character formatting/Strikethrough",
        "menu:Type/Character formatting/Subscript",
        "menu:Type/Character formatting/Superscript",
        "menu:Type/Character formatting/All caps",
        "menu:Type/Character formatting/Small caps",
        "menu:Type/Character formatting/Increase font size",
        "menu:Type/Character formatting/Decrease font size",
        "menu:Type/Paragraph formatting/Align left",
        "menu:Type/Paragraph formatting/Align center",
        "menu:Type/Paragraph formatting/Align right",
        "menu:Type/Paragraph formatting/Justify",
        "menu:Type/Paragraph formatting/Increase indent",
        "menu:Type/Paragraph formatting/Decrease indent",
        "menu:Type/Paragraph formatting/Line spacing 1",
        "menu:Type/Paragraph formatting/Line spacing 1.5",
        "menu:Type/Paragraph formatting/Line spacing 2",
        "menu:Type/Paragraph formatting/Increase leading",
        "menu:Type/Paragraph formatting/Decrease leading",
        "menu:Type/Character formatting/Increase tracking",
        "menu:Type/Character formatting/Decrease tracking",
        "menu:Object/Transform/Transform each…",
        "menu:Object/Transform/Reflect horizontally",
        "menu:Object/Transform/Reflect vertically",
        "menu:Object/Transform/Reflect…",
        "menu:Object/Transform/Transform again",
        "menu:Object/Effects/Effects…",
        "menu:File/Open…",
        "menu:File/Export PDF…",
        "menu:Help/Search commands…",
        "menu:Data/Data workspace…",
      );
      await openShell(page, { doc: true });
      await select(page, [SHELL.frame]);
      const all = await modes(page);
      expect(all.length).toBeGreaterThanOrEqual(6);
      const mine = all.filter((_, i) => i % WORKSPACE_PARTS === part);
      for (const mode of mine) {
        await setMode(page, mode);
        const rows = await matrixRow(page);
        expect({
          mode,
          missing: rows.filter((r) => !r.rendered).map((r) => r.at),
          mismatched: rows
            .filter((r) => r.barEnabled !== r.registryEnabled)
            .map((r) => r.path),
        }).toEqual({ mode, missing: [], mismatched: [] });
      }
    });

  // One test per top-level menu, per Object ▸ Effects group and per other
  // Object submenu: the whole bar in one test took 2.1 min of its 3-minute CI
  // budget on 2026-10-30 and passed it on 2026-11-01 as the Effects, Envelope,
  // Brushes, ML, Mesh and Warps rows landed (176 s of 180 s locally). The cost
  // grows with the row count, so a longer timeout would only postpone it, and
  // a top menu alone (Object, 2 min) was still too close: with its submenus it
  // took 2.9 min locally on 2026-11-15 and timed out on the runners. Each test
  // opens the shell once and clicks only its own unit's rows (unitOf).
  for (const unit of DISPATCH_UNITS) {
    test(`clicking an enabled row runs exactly its command: ${unit}`, async ({
      page,
    }) => {
      covers(
        "menu:Help/Documentation",
        "menu:Help/IDML format reference",
        "menu:Help/Report an issue…",
        "menu:Help/About Paged…",
        "menu:Help/Copy version details",
        "menu:Help/Guides/Scripting the editor",
        "menu:Help/Guides/Templates and fields",
        "menu:Help/Guides/Built-in modules",
        "menu:Help/Diagnostics/Journal",
        "menu:Help/Diagnostics/Activity and errors",
        "menu:File/Open by format/PDF…",
        "menu:File/Save",
        "menu:File/Export IDML copy…",
        "menu:File/Export center",
        "menu:Edit/Settings/Customize quick controls",
        "menu:Edit/Settings/Shortcuts",
        "menu:Edit/Settings/Document setup",
        "menu:Edit/Undo",
        "menu:Edit/Redo",
        "menu:View/Zoom in",
        "menu:View/Zoom out",
        "menu:View/100%",
        "menu:View/Fit document",
        "menu:View/Fit page",
        "menu:View/Fit spread",
        "menu:View/Fit selection",
        "menu:Layout/First page",
        "menu:Layout/Previous page",
        "menu:Layout/Next page",
        "menu:Layout/Last page",
        "menu:View/Editing aids/Text threads",
        "menu:View/Grids and snapping/Snap to points",
        "menu:View/Editing aids/Show heading anchors",
        "menu:Edit/Select all",
        "menu:Object/Arrange/Bring to front",
        "menu:Object/Arrange/Bring forward",
        "menu:Object/Arrange/Send backward",
        "menu:Object/Arrange/Send to back",
        "menu:Object/Align",
        "menu:Object/Frame fitting",
        "menu:Object/Text wrap",
        "menu:Object/Group",
        "menu:Object/Ungroup",
        "menu:Object/Select/Select parent group",
        "menu:Object/Transform/Nudge left",
        "menu:Object/Transform/Nudge right",
        "menu:Object/Transform/Nudge up",
        "menu:Object/Transform/Nudge down",
        "menu:Object/Delete",
        "menu:Object/Masks/Clipping mask/Make",
        "menu:Object/Masks/Clipping mask/Release",
        "menu:Object/Masks/Clipping mask/Edit contents",
        "menu:Object/Lock",
        "menu:Object/Unlock all on spread",
        "menu:Object/Hide",
        "menu:Object/Show all on spread",
        "menu:Help/Keyboard shortcuts",
        "menu:Insert/Text frame",
        "menu:Insert/Rectangle",
        "menu:Insert/Ellipse",
        "menu:Insert/Line",
        "menu:Insert/Table…",
        "menu:Insert/More shapes/Star…",
        "menu:Insert/Fields and data/Barcode…",
        "menu:File/Place image…",
        "menu:Insert/Place image…",
        "menu:Layout/Add page",
        "menu:Layout/Append page",
        "menu:Layout/Delete pages…",
        "menu:File/Automate/Run document command…",
        "menu:Insert/Fields and data/Field…",
        "menu:Insert/Links and references/Hyperlink…",
        "menu:Insert/Story elements/Anchored frame…",
        "menu:Type/Set field value…",
        "menu:Object/Paths/Path/Insert point…",
        "menu:Object/Paths/Path/Remove point…",
        "menu:Object/Paths/Path/Move point…",
        "menu:Object/Paths/Path/Close path",
        "menu:Object/Paths/Path/Join paths",
        "menu:Object/Paths/Path/Outline stroke…",
        "menu:Object/Paths/Path/Offset path…",
        "menu:Object/Paths/Pathfinder/Unite",
        "menu:Object/Paths/Pathfinder/Subtract",
        "menu:Object/Paths/Pathfinder/Intersect",
        "menu:Object/Paths/Pathfinder/Exclude",
        "menu:Object/Paths/Pathfinder/Divide",
        "menu:Object/Paths/Pathfinder/Trim",
        "menu:Object/Paths/Pathfinder/Merge",
        "menu:Object/Paths/Pathfinder/Crop",
        "menu:Object/Paths/Pathfinder/Outline",
        "menu:Object/Paths/Pathfinder/Minus back",
        "menu:Object/Paths/Pathfinder/Keep or remove faces…",
        "menu:Object/Paths/Type on a path/Attach…",
        "menu:Object/Paths/Type on a path/Detach",
        "menu:Object/Paths/Corners/Rounded",
        "menu:Object/Paths/Corners/Inverse rounded",
        "menu:Object/Paths/Corners/Bevel",
        "menu:Object/Paths/Corners/Fancy",
        "menu:Object/Paths/Corners/None",
        "menu:Object/Appearance/Add fill",
        "menu:Object/Appearance/Add stroke",
        "menu:Object/Appearance/Clear appearance",
        "menu:Object/Paths/Stroke/Dashes…",
        "menu:Object/Masks/Opacity mask/Make…",
        "menu:Object/Masks/Opacity mask/Release",
        "menu:Object/Transform/Step and repeat…",
        "menu:Layout/Move pages…",
        "menu:Layout/New master…",
        "menu:Layout/Master pages",
        "menu:Layout/Document setup",
        "menu:Object/Effects/Global light…",
        "menu:File/Open as template…",
        "menu:File/New document…",
        "menu:File/New from a brief…",
        "menu:File/Open recent…",
        "menu:View/Editing aids/Show issue markers",
        "menu:View/Diagnostics/X-Ray",
        "menu:View/Diagnostics/Typography debugger",
        "menu:File/Close",
        "menu:File/Save a copy…",
        "menu:File/Print…",
        "menu:File/Package for handoff…",
        "menu:File/Publication setup…",
        "menu:Layout/Margins and columns",
        "menu:Layout/Ruler guides",
        "menu:Layout/Create guides…",
        "menu:Layout/Numbering and sections",
        "menu:Type/Character",
        "menu:Type/Paragraph",
        "menu:Type/Tabs",
        "menu:Type/Bullets and numbering",
        "menu:Type/Paragraph styles",
        "menu:Type/Character styles",
        "menu:Type/Clear local overrides",
        "menu:Type/Glyphs",
        "menu:Type/Text variables",
        "menu:Insert/Story elements/Footnote",
        "menu:Insert/Story elements/Endnote",
        "menu:Insert/Links and references/Bookmark…",
        "menu:Insert/Links and references/Cross-reference…",
        "menu:Insert/Links and references/New index entry…",
        "menu:Type/Character formatting/Bold",
        "menu:Type/Character formatting/Italic",
        "menu:Type/Character formatting/Underline",
        "menu:Type/Character formatting/Strikethrough",
        "menu:Type/Character formatting/Subscript",
        "menu:Type/Character formatting/Superscript",
        "menu:Type/Character formatting/All caps",
        "menu:Type/Character formatting/Small caps",
        "menu:Type/Character formatting/Increase font size",
        "menu:Type/Character formatting/Decrease font size",
        "menu:Type/Paragraph formatting/Align left",
        "menu:Type/Paragraph formatting/Align center",
        "menu:Type/Paragraph formatting/Align right",
        "menu:Type/Paragraph formatting/Justify",
        "menu:Type/Paragraph formatting/Increase indent",
        "menu:Type/Paragraph formatting/Decrease indent",
        "menu:Type/Paragraph formatting/Line spacing 1",
        "menu:Type/Paragraph formatting/Line spacing 1.5",
        "menu:Type/Paragraph formatting/Line spacing 2",
        "menu:Type/Paragraph formatting/Increase leading",
        "menu:Type/Paragraph formatting/Decrease leading",
        "menu:Type/Character formatting/Increase tracking",
        "menu:Type/Character formatting/Decrease tracking",
        "menu:Object/Transform/Transform each…",
        "menu:Object/Transform/Reflect horizontally",
        "menu:Object/Transform/Reflect vertically",
        "menu:Object/Transform/Reflect…",
        "menu:Object/Transform/Transform again",
        "menu:Object/Effects/Effects…",
        "menu:File/Open…",
        "menu:File/Export PDF…",
        "menu:Help/Search commands…",
        "menu:Data/Data workspace…",
      );
      // An AI service answers: New from a brief is offered only with one
      // (ADR 252, F-25).
      await aiServiceIsThere(page);
      await openShell(page, { doc: true });
      const inUnit = (r: MenuRow) => unitOf(r.path) === unit;
      // Edit ▸ Undo and Redo enable with a step each way: two edits, one
      // taken back. Before the recorder: a page added registers the app's
      // commands again, over the recorder's.
      if (unit === "Edit") {
        await page.evaluate(async () => {
          const { client } = (
            globalThis as unknown as {
              __canvas: {
                client: {
                  mutate(m: unknown): Promise<unknown>;
                  undo(): Promise<unknown>;
                };
              };
            }
          ).__canvas;
          const insert = {
            op: "insertPage",
            args: { afterPageId: null, masterId: null },
          };
          await client.mutate(insert);
          await client.mutate(insert);
          await client.undo();
        });
        await expect
          .poll(async () => {
            const live = await liveMenu(page);
            return ["Edit/Undo", "Edit/Redo"].map(
              (at) => live.find((r) => r.path === at)?.enabled,
            );
          })
          .toEqual([true, true]);
      }
      const rows = hostRows(await liveMenu(page)).filter(inUnit);
      const recorder = await recordCommands(page, [
        ...new Set(rows.map((r) => r.command)),
      ]);
      const done = new Set<string>();
      // These contexts between them enable every row that can enable: a
      // frame, nothing, and a caret for the verbs aimed at text (editor ADR
      // 1218's target-typed commands: Type ▸ Clear local overrides, Insert ▸
      // Links and references ▸ New index entry…).
      for (const setup of [
        () => select(page, [SHELL.frame]),
        () => select(page, []),
        // Layout ▸ Go back / Go forward (editor ADR 1211) enable once the
        // navigation history holds a place each way.
        () =>
          page.evaluate(() => {
            type Nav = {
              record(from: object, to: object): void;
              back(current: object): unknown;
            };
            const nav = (
              globalThis as unknown as {
                __paged?: { camera?: { navigation?: Nav } };
              }
            ).__paged?.camera?.navigation;
            const at = (tx: number) => ({ scale: 1, tx, ty: 0, rotation: 0 });
            nav?.record(at(0), at(500));
            nav?.record(at(500), at(1000));
            nav?.back(at(1000));
          }),
        async () => {
          await select(page, [SHELL.text]);
          await setCaret(page);
        },
      ]) {
        await setup();
        for (const row of hostRows(await liveMenu(page)).filter(inUnit)) {
          if (done.has(row.path) || !row.enabled) continue;
          await clickMenuRow(page, domPathOf(row));
          await expect
            .poll(() => recorder.take().then((c) => c.join(",")))
            .toBe(row.command);
          done.add(row.path);
        }
      }
      await recorder.restore();
      // What never enabled is a seam or a label, nothing else.
      expect(rows.length).toBeGreaterThan(0);
      const never = rows.filter(
        (r) => !done.has(r.path) && !(r.path in ENABLED_ELSEWHERE),
      );
      expect(
        never.filter((r) => !r.seam && r.kind !== "label").map((r) => r.path),
      ).toEqual([]);
    });
  }

  // Finding SH-8 (UX F-14), fixed (ADR 249): with nothing selected every
  // Object verb was enabled, and choosing one did nothing and said
  // nothing. Each command's `when` now asks for a selection and the menu
  // reads the command's `when`.
  test("SH-8 (F-14): with nothing selected, the Object verbs that need a selection are disabled", async ({
    page,
  }) => {
    covers(
      "menu:Object/Arrange/Bring to front",
      "menu:Object/Group",
      "menu:Object/Ungroup",
      "menu:Object/Delete",
      "menu:Object/Transform/Nudge left",
      "menu:Object/Masks/Clipping mask/Make",
    );
    await openShell(page, { doc: true });
    await select(page, []);
    const on = enabledOf(await matrixRow(page));
    for (const p of [
      "Object/Arrange/Bring to front",
      "Object/Arrange/Bring forward",
      "Object/Arrange/Send backward",
      "Object/Arrange/Send to back",
      "Object/Group",
      "Object/Ungroup",
      "Object/Select/Select parent group",
      "Object/Transform/Nudge left",
      "Object/Delete",
      "Object/Masks/Clipping mask/Make",
      "Object/Masks/Clipping mask/Release",
      "Object/Masks/Clipping mask/Edit contents",
      "Object/Lock",
      "Object/Hide",
    ])
      expect({ p, on: on.get(p) }).toEqual({ p, on: false });
  });

  // Finding SH-4 (fixed): the View toggles (Text threads, Snap to
  // points, Show heading anchors) rendered as plain items with no checked
  // state; they are menuitemcheckbox rows now (`checked` on the item).
  test("SH-4: a View toggle shows its checked state", async ({ page }) => {
    covers(
      "menu:View/Editing aids/Text threads",
      "menu:View/Grids and snapping/Snap to points",
    );
    await openShell(page, { doc: true });
    // Snap to points is ON by default; it lives in View ▸ Grids and
    // snapping since the menus of chapter 33 (editor ADR 1218, amended).
    const snap = await menus.reveal(page, [
      "View",
      "Grids and snapping",
      "Snap to points",
    ]);
    await expect(snap).toHaveAttribute("role", "menuitemcheckbox");
    await expect(snap).toHaveAttribute("aria-checked", "true", {
      timeout: 2_000,
    });
    await menus.close(page);
  });

  test("View/Editing aids/Data bindings toggles the binding badges and is remembered", async ({
    page,
  }) => {
    // Data ADR 566 — the data markers are an editing aid (they moved from
    // View ▸ Show data markers).
    covers("menu:View/Editing aids/Data bindings");
    await openShell(page, { doc: true });
    const stored = () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("paged.view.editingAids") ?? "{}")
            .dataMarkers ?? false,
      );
    expect(await stored()).toBe(false);
    await clickMenuRow(page, "View/Editing aids/Data bindings");
    await expect.poll(stored).toBe(true);
    await clickMenuRow(page, "View/Editing aids/Data bindings");
    await expect.poll(stored).toBe(false);
  });
});

test.describe("the derived menu families", () => {
  for (const family of ["Window/*", "Plugins/*"] as const) {
    test(`${family}: every member is on the bar, enabled per its when, and opens its panel`, async ({
      page,
    }) => {
      if (family === "Window/*") covers("menu:Window/*");
      else covers("menu:Plugins/*");
      await openShell(page, { doc: true });
      const all = await liveMenu(page);
      const members = all.filter((r) => menuFamily(r) === family);
      // A floor, so an empty registry cannot pass.
      expect(members.length).toBeGreaterThan(family === "Window/*" ? 40 : 10);
      // Each member shows a REGISTERED panel.
      const unregistered = await page.evaluate(
        (ids) =>
          ids.filter(
            (id) =>
              !(
                globalThis as unknown as {
                  __canvas: {
                    registries: { panels: { get(id: string): unknown } };
                  };
                }
              ).__canvas.registries.panels.get(id),
          ),
        members.map((m) => m.command.slice("paged.panel.show.".length)),
      );
      expect(unregistered).toEqual([]);
      const recorder = await recordCommands(
        page,
        members.map((m) => m.command),
      );
      const problems: string[] = [];
      for (const m of members) {
        // A plugin panel named like one of the plugin's command submenus
        // is nested into it as "<name> panel" (MenuBar's namesake rule).
        const at = domPathOf(m);
        const segs = at.split("/");
        const namesake = [...segs, `${segs[segs.length - 1]} panel`].join("/");
        // A plugin's own menu entry for the same panel wins the row (one
        // command, one row; the first contributor's label): Plugins ▸ Data
        // shows the plugin's "Data sources…" for the derived "Data sources".
        const plugin = segs[1];
        const own = all
          .filter(
            (r) =>
              r.command === m.command &&
              menuFamily(r) === null &&
              r.path.startsWith(`${plugin}/`),
          )
          .map((r) => domPathOf(r));
        let row: { disabled: boolean } | null = null;
        for (const candidate of [at, namesake, ...own]) {
          row = await menuRow(page, candidate, { click: true });
          if (row) break;
        }
        // UX audit F-18 — a plugin's own row that opens the panel through
        // its dialog ("Data query…") stands for the panel's row ("Data
        // query"), which the bar drops: one entry per panel.
        if (!row && family === "Plugins/*" && (await menuRow(page, `${at}…`)))
          continue;
        if (!row) {
          problems.push(`${m.path}: not on the bar`);
          continue;
        }
        if (row.disabled === m.enabled) {
          problems.push(
            `${m.path}: bar disabled ${row.disabled}, when ${m.enabled}`,
          );
          continue;
        }
        if (m.enabled) {
          await expect
            .poll(() => recorder.take().then((c) => c.join(",")))
            .toBe(m.command);
        }
      }
      expect(problems).toEqual([]);
      await recorder.restore();
    });
  }

  test("Window/*: inside a plugin frame, another content type's panels are not offered", async ({
    page,
  }) => {
    covers("menu:Window/*", "menu:Plugins/*");
    await openShell(page, { doc: true });
    await enterVectorGraphic(page);
    const rows = (await liveMenu(page)).filter((r) => menuFamily(r) !== null);
    // The registry's verdict per member: the panel-belongs-here rule.
    const verdicts = await page.evaluate(
      (list) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              registries: {
                editContexts: {
                  list(): Array<{ type: string; panelIds?: string[] }>;
                };
              };
            };
          }
        ).__canvas.registries;
        return list.map((cmd) => {
          const id = cmd.slice("paged.panel.show.".length);
          const claim = c.editContexts
            .list()
            .find((ec) => ec.panelIds?.includes(id));
          return { cmd, claimedBy: claim?.type ?? null };
        });
      },
      rows.map((r) => r.command),
    );
    const byCmd = new Map(verdicts.map((v) => [v.cmd, v.claimedBy]));
    for (const r of rows) {
      const claimedBy = byCmd.get(r.command);
      const offered = claimedBy === null || claimedBy === "vectorGraphic";
      expect({ path: r.path, enabled: r.enabled }).toEqual({
        path: r.path,
        enabled: offered,
      });
    }
    // At least one panel of another content type exists to be hidden.
    expect(
      verdicts.some(
        (v) => v.claimedBy !== null && v.claimedBy !== "vectorGraphic",
      ),
    ).toBe(true);
  });
});
