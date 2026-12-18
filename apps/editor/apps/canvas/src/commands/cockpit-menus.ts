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

// Cockpit — the kit's nine-menu line (File Edit Layout Type Object
// Data View Window Help). Real commands register elsewhere
// (File/Open IDML…, File/Export PDF…, Edit/Undo…, View/Zoom…, the
// registry-driven Window menu); everything here is the VISIBLE,
// honestly-disabled remainder of the kit's menu skeleton — each
// item lights up when its backing lands. Sentence case per the
// content rules.

import {
  PAGED_FILE_NEW_DIALOG,
  PAGED_FILE_NEW_FROM_BRIEF,
  placed,
  type RouteContribution,
} from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { PAGED_FILE_PRINT } from "../app/print-pdf";
import { PACKAGE_COMMAND } from "../app/package/package-command";
import {
  PAGED_FILE_PUBLICATION_SETUP,
  PAGED_LAYOUT_MARGINS_COLUMNS,
} from "../app/publication-setup/publication-setup-command";
import { CREATE_GUIDES_COMMAND } from "../panels/pages/create-guides-dialog";

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  "New document…": "New document…",
  "New from a brief…": "New from a brief…",
  "Open recent…": "Open recent…",
  Close: "Close",
  "Package…": "Package…",
  "Package for handoff…": "Package for handoff…",
  "Publication setup…": "Publication setup…",
  "Print…": "Print…",
  "Margins and columns…": "Margins and columns…",
  "Ruler guides…": "Ruler guides…",
  "Create guides…": "Create guides…",
  "Numbering and section options…": "Numbering and section options…",
  "Character…": "Character…",
  "Paragraph…": "Paragraph…",
  "Tabs…": "Tabs…",
  "Bullets and numbering…": "Bullets and numbering…",
  "Paragraph styles": "Paragraph styles",
  "Character styles": "Character styles",
  "Glyphs…": "Glyphs…",
  "Text variables": "Text variables",
  Transform: "Transform",
  Effects: "Effects",
  "Effects…": "Effects…",
  "Transparency…": "Transparency…",
  "Appearance…": "Appearance…",
  "Picture adjustments…": "Picture adjustments…",
  Settings: "Settings",
  "Models…": "Models…",
  // A former segment: search reads Object ▸ Generate image… through it.
  "Generate image…": "Generate image…",
});

/** A row that raises a registered panel (the registry derives a
 *  `paged.panel.show.<id>` command for every panel). */
const panel = (id: string, route?: string): RouteContribution =>
  placed(`paged.panel.show.${id}`, {}, route);

/** The rows; where each sits is its placement table's (shell
 *  `chrome/menu/placement`). */
export const COCKPIT_MENU_SEAMS: RouteContribution[] = [
  // ── File ── Editor ADR 1220 — the New document dialog (presets, size,
  //    pages, bleed, margins and columns); `paged.file.new` stays the
  //    quick blank path. `Save (.paged)` and `Place…` were seams here
  //    until their commands landed (commands/app/file.ts,
  //    commands/insert/), which took the same slots.
  placed(PAGED_FILE_NEW_DIALOG),
  placed(PAGED_FILE_NEW_FROM_BRIEF),
  // File ▸ Package… collects the document, its links and its fonts into a
  //    folder (Direct Layout 13.22, ADR 1248 DL-D5); File ▸ Print… was a
  //    seam until it printed (app/print-pdf.ts).
  placed(PACKAGE_COMMAND),
  // File ▸ Publication setup… (Direct Layout 18.05), also the document
  //    name in the breadcrumb.
  placed(PAGED_FILE_PUBLICATION_SETUP),
  placed(PAGED_FILE_PRINT),
  // ── Layout ── (pages are real, from commands/insert). UX audit F-15
  //    (editor ADR 1221): three of these were "soon" seams while Window ▸
  //    Structure had working panels for them; they raise those panels
  //    now, as the Type menu's rows do. Create guides… (rows and columns
  //    of guides in one step) was a seam until its dialog landed
  //    (panels/pages/create-guides-dialog.tsx, Direct Layout DG).
  placed(PAGED_LAYOUT_MARGINS_COLUMNS),
  panel("paged.guides"),
  placed(CREATE_GUIDES_COMMAND),
  panel("paged.section-options"),
  // ── Type ── all four were `soon` seams while the panels they name
  //    were registered and working; a whole top-level menu of dead
  //    items. They raise those panels now.
  panel("paged.character"),
  panel("paged.paragraph"),
  panel("paged.tabs"),
  panel("paged.bullets-numbering"),
  panel("paged.paragraph-styles"),
  panel("paged.character-styles"),
  panel("paged.glyphs"),
  panel("paged.text-variables"),
  // ── Object ── `Arrange` and `Group` were seams here until the
  //    `paged.object.*` command layer landed (commands/object/).
  // Object ▸ Effects: the Effects panel, and Global light… (registered
  // with its dialog, panels/appearance/global-light-dialog.tsx).
  panel("paged.effects"),
  // Editor ADR 309 — the Transparency and Appearance panels beside it; the
  // effect kinds themselves follow as Object ▸ Effects ▸ <group> rows
  // (effect-menu.ts).
  panel("paged.transparency"),
  panel("paged.appearance"),
  // Engine ADR 1037 — the placed picture's filter stack.
  panel("paged.picture-adjustments"),
  // Editor ADR 313 — Generate Image (a prompt fills any image frame) is
  // Image ▸ Generate ▸ Generate image… now, the image module's row, which
  // opens this panel outside the image (the brief's chapter 33); Window ▸
  // Objects and images keeps it.
  // ── Edit ▸ Settings ── editor ADR 290: the ML service's models. The
  //    brief's 08.02 adds the quick controls, the shortcut directory and
  //    the publication's setup (a second route to each panel).
  panel("paged.models"),
  panel("paged.control", "settings"),
  panel("paged.keyboard-shortcuts", "settings"),
  placed(PAGED_FILE_PUBLICATION_SETUP, {}, "settings"),
  // ── File, Object, Layout ── the panels the brief's 08.01, 08.04 and
  //    08.06 open from their menus.
  panel("paged.export-center"),
  panel("paged.align"),
  panel("paged.frame-fitting"),
  panel("paged.text-wrap"),
  panel("paged.master-pages"),
  placed(PAGED_FILE_PUBLICATION_SETUP, {}, "layout"),
  // ── Help ▸ Diagnostics ── (08.10): the journal and the activity log.
  panel("paged.journal"),
  panel("paged.problems"),
  // ── Data ── D1: the Data rows open the same panels the Data-layout
  //    toolbar's pills do, through the panel-show commands the registry
  //    derives (commands/insert/plugin-inserts.ts). ── Help ── E1/E5:
  //    Keyboard shortcuts opens a panel rendered from the live keybinding
  //    registry (commands/insert/menu.ts); Documentation opens
  //    docs.paged.media (commands/app/help.ts).
];
