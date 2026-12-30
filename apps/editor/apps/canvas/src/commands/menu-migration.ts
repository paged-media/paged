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

// THE MENU MIGRATION TABLE (editor ADR 1248; Direct Layout MN-1, MN-2 and
// MN-3; the design brief's chapter 33, "Command migration"). Where each
// menu row of today goes in the Direct Layout menus: every old address
// (a `menu:` id, or a submenu's or a section's path) with the command it
// runs and the route the brief proposes for it.
//
// It is the plan, not the menus. The menus are the placement tables (shell
// `chrome/menu/placement/`), and MN-1 moves nothing: a row whose route the
// brief changes still sits where it sat. MN-3 carries out a move by editing
// the row's placement (its path and label) and recording the old address in
// its `formerPaths`; `bun scripts/feature-ids.mjs --deprecate-moved` then
// files the old `menu:` id as a deprecation with the new one as its
// replacement, from the route's `formerPaths` or from this table. Until
// then the table also feeds search (MN-2): an old path, in English and in
// German, finds its command (`menuSearchAliases`).
//
// A row the brief lists with no change keeps its address as its route. A
// submenu's children move with it unless the table lists them itself
// (`proposedAddress`). Addresses are as rows register them: a plug-in's
// own top-level menu (`Draw/…`) is what the bar folds into Plugins ▸ Draw,
// so the brief's "Plugins › Spreadsheets" is the address `Spreadsheets`.
// Draw and Image are also the contextual menus of the drawing and image
// editors. Rows of a plug-in move in that plug-in's sources.

import { menuLabel, menuPlacements, routeAddress } from "@paged-media/shell";
import type { Strings } from "@paged-media/strings";

/** One old address and where the brief sends it. */
export interface MenuMove {
  /** A row (a command's menu row), a submenu (its children follow it) or a
   *  section (a heading inside a menu, Window's Workspace and Panels). */
  readonly kind: "row" | "submenu" | "section";
  /** The address today, the `menu:` id of a row; a submenu's path. */
  readonly from: string;
  /** The command the row runs; null for a submenu or a section. */
  readonly command: string | null;
  /** The route the brief proposes, as a path. Equal to `from`: no change. */
  readonly to: string;
  /** Further routes to the same command or children: a sibling
   *  destination ("+" in the brief) or an "Also …". */
  readonly also?: readonly string[];
  /** The heading inside the destination the row sits under (Type ▸
   *  Character formatting: Emphasis). */
  readonly section?: string;
  /** A seam the brief keeps out of the menus until it is supported. */
  readonly reserved?: true;
  /** Words the brief adds for search (the former Utilities entries). */
  readonly terms?: readonly string[];
}

type More = Pick<MenuMove, "also" | "section" | "reserved" | "terms">;

const row = (
  from: string,
  command: string,
  to: string,
  more: More = {},
): MenuMove => ({ kind: "row", from, command, to, ...more });

const submenu = (from: string, to: string, more: More = {}): MenuMove => ({
  kind: "submenu",
  from,
  command: null,
  to,
  ...more,
});

const section = (from: string, to: string, more: More = {}): MenuMove => ({
  kind: "section",
  from,
  command: null,
  to,
  ...more,
});

/** Chapter 33's first-level entries: the 233 rows, submenus and sections of
 *  the ten permanent menus and the contextual Draw menu, in its order. */
export const BRIEF_MENU_ENTRIES: readonly MenuMove[] = [
  // File: open, save, place and deliver.
  row("File/New document…", "paged.file.newDialog", "File/New document…"),
  row(
    "File/New from a brief…",
    "paged.file.newFromBrief",
    "File/New from a brief…",
  ),
  row("File/Open…", "paged.file.openIdml", "File/Open…"),
  row("File/Open recent…", "paged.file.openRecent", "File/Open recent…"),
  row(
    "File/Open as template…",
    "paged.template.openAsTemplate",
    "File/Open as template…",
  ),
  row("File/Open PDF…", "paged.file.openPdf", "File/Open by format/PDF…"),
  row(
    "File/Open PowerPoint deck…",
    "media.paged.slide.command.importPptx",
    "File/Open by format/PowerPoint deck…",
  ),
  submenu("File/Import", "File/Import artwork"),
  row("File/Close", "paged.file.close", "File/Close"),
  row("File/Save (.paged)", "paged.file.savePaged", "File/Save"),
  row("File/Save As IDML…", "paged.file.saveAsIdml", "File/Export IDML copy…"),
  row("File/Place…", "paged.insert.placeImage", "File/Place image…", {
    also: ["Insert/Place image"],
  }),
  row("File/Export PDF…", "paged.file.exportPdf", "File/Export PDF…"),
  submenu("File/Export", "File/Other formats"),
  row(
    "File/Export PowerPoint deck…",
    "media.paged.slide.command.exportPptx",
    "File/Other formats/PowerPoint deck…",
  ),
  row(
    "File/Export…",
    "media.paged.slide.command.export",
    "File/Other formats/Export presentation…",
  ),
  row("File/Package…", "paged.file.package", "File/Package for handoff…"),
  row("File/Print…", "paged.file.print", "File/Print…"),
  row(
    "File/Save as template…",
    "media.paged.slide.command.saveAsTemplate",
    "File/Other formats/Save as presentation template…",
  ),
  submenu("File/Automate", "File/Automate"),
  // Edit: history, clipboard, selection and find. The image editor's rows move to its own menu.
  // "Undo leading change" is the brief's example: the row names the actual
  // operation (its labelFor), so the route stays Edit ▸ Undo.
  row("Edit/Undo", "paged.editor.undo", "Edit/Undo"),
  row("Edit/Redo", "paged.editor.redo", "Edit/Redo"),
  row("Edit/History", "paged.panel.show.paged.history", "Edit/History"),
  row("Edit/Cut", "paged.edit.cut", "Edit/Cut"),
  row("Edit/Copy", "paged.edit.copy", "Edit/Copy"),
  row("Edit/Paste", "paged.edit.paste", "Edit/Paste"),
  row("Edit/Paste in place", "paged.edit.pasteInPlace", "Edit/Paste in place"),
  row("Edit/Duplicate", "paged.edit.duplicate", "Edit/Duplicate"),
  submenu("Edit/Edit colors", "Edit/Edit colors"),
  row(
    "Edit/Content-aware fill…",
    "media.paged.image.command.contentAwareFillWorkspace",
    "Image/Brushes and fill/Content-aware fill…",
  ),
  row(
    "Edit/Selection to path",
    "media.paged.image.command.selectionToPath",
    "Image/Selection/Selection to path",
  ),
  row(
    "Edit/Path to selection",
    "media.paged.image.command.pathToSelection",
    "Image/Selection/Path to selection",
  ),
  row(
    "Edit/Free transform",
    "media.paged.image.command.freeTransform",
    "Image/Transform pixels/Free transform",
  ),
  submenu("Edit/Transform", "Image/Transform pixels"),
  row(
    "Edit/Puppet warp…",
    "media.paged.image.command.puppetWarp",
    "Image/Transform pixels/Puppet warp…",
  ),
  row(
    "Edit/Content-aware scale…",
    "media.paged.image.command.contentAwareScale",
    "Image/Transform pixels/Content-aware scale…",
  ),
  row("Edit/Select all", "paged.edit.selectAll", "Edit/Select all"),
  submenu("Edit/Select same", "Edit/Select same"),
  row("Edit/Find…", "paged.edit.find", "Edit/Find…"),
  row("Edit/Find and replace…", "paged.edit.replace", "Edit/Find and replace…"),
  row("Edit/Find next", "paged.edit.findNext", "Edit/Find next"),
  row("Edit/Find previous", "paged.edit.findPrevious", "Edit/Find previous"),
  row("Edit/Go to page…", "paged.edit.goTo", "Layout/Go to page…"),
  submenu("Edit/Settings", "Edit/Settings"),
  row(
    "Edit/Run command…",
    "paged.core.runCommand",
    "File/Automate/Run document command…",
  ),
  // Insert: add content by purpose (the bar gathers every core menu's `Insert …` rows here).
  row(
    "Object/Insert text frame",
    "paged.insert.textFrame",
    "Insert/Text frame",
  ),
  row("Object/Insert rectangle", "paged.insert.rectangle", "Insert/Rectangle"),
  row("Object/Insert ellipse", "paged.insert.ellipse", "Insert/Ellipse"),
  row("Object/Insert line", "paged.insert.line", "Insert/Line"),
  row("Object/Insert table", "paged.insert.table", "Insert/Table…"),
  row("Object/Insert star…", "paged.insert.star", "Insert/More shapes/Star…"),
  row(
    "Object/Insert barcode…",
    "paged.insert.barcode",
    "Insert/Fields and data/Barcode…",
  ),
  row(
    "Object/Insert data binding…",
    "media.paged.data.command.defineBinding",
    "Insert/Fields and data/Data binding…",
  ),
  row(
    "Object/Insert spreadsheet…",
    "media.paged.sheet.command.importXlsx",
    "Insert/Documents and embeds/Spreadsheet…",
  ),
  row(
    "Object/Insert web frame",
    "media.paged.web.command.insertWebFrame",
    "Insert/Documents and embeds/Web frame",
  ),
  row(
    "Object/Insert Word document…",
    "media.paged.doc.command.placeDoc",
    "Insert/Documents and embeds/Word document…",
  ),
  row(
    "Object/Insert arc…",
    "media.paged.draw.command.insertArcOptions",
    "Insert/More shapes/Arc…",
  ),
  row(
    "Object/Insert spiral…",
    "media.paged.draw.command.insertSpiralOptions",
    "Insert/More shapes/Spiral…",
  ),
  row(
    "Object/Insert rectangular grid…",
    "media.paged.draw.command.insertRectGridOptions",
    "Insert/More shapes/Rectangular grid…",
  ),
  row(
    "Object/Insert polar grid…",
    "media.paged.draw.command.insertPolarGridOptions",
    "Insert/More shapes/Polar grid…",
  ),
  row(
    "Object/Insert flare…",
    "media.paged.draw.command.insertFlareOptions",
    "Insert/More shapes/Flare…",
  ),
  row(
    "Object/Insert field…",
    "paged.core.insertField",
    "Insert/Fields and data/Field…",
  ),
  row(
    "Object/Insert hyperlink…",
    "paged.core.insertHyperlink",
    "Insert/Links and references/Hyperlink…",
  ),
  row(
    "Object/Insert anchored frame…",
    "paged.core.insertAnchoredFrame",
    "Insert/Story elements/Anchored frame…",
  ),
  row(
    "Insert/Shapes…",
    "media.paged.slide.command.insertShapes",
    "Insert/Slide media/Shapes…",
  ),
  row(
    "Insert/Pictures…",
    "media.paged.slide.command.insertPicture",
    "Insert/Slide media/Pictures…",
  ),
  row(
    "Insert/Icons…",
    "media.paged.slide.command.insertIcon",
    "Insert/Slide media/Icons…",
  ),
  row(
    "Insert/Video…",
    "media.paged.slide.command.insertVideo",
    "Insert/Slide media/Video…",
  ),
  row(
    "Insert/Audio…",
    "media.paged.slide.command.insertAudio",
    "Insert/Slide media/Audio…",
  ),
  row(
    "Type/Insert footnote",
    "paged.insert.footnote",
    "Insert/Story elements/Footnote",
  ),
  row(
    "Type/Insert endnote",
    "paged.insert.endnote",
    "Insert/Story elements/Endnote",
  ),
  row(
    "Type/Insert bookmark…",
    "paged.insert.bookmark",
    "Insert/Links and references/Bookmark…",
  ),
  row(
    "Type/Insert cross-reference…",
    "paged.insert.crossReference",
    "Insert/Links and references/Cross-reference…",
  ),
  // Object: work on frames and objects. Draw's rows move to Draw.
  // The image module's row: outside the image it opens the host's
  // Generate image panel (paged.generate-image), inside it the image's own.
  row(
    "Object/Generate image…",
    "media.paged.image.command.generateImage",
    "Image/Generate/Generate image…",
  ),
  row(
    "Object/Convert Placed PDF to Vectors",
    "media.paged.pdf.command.convertPlaced",
    "PDF/Convert placed PDF to vectors",
  ),
  submenu("Object/Envelope distort", "Draw/Distort and warp/Envelope distort"),
  row(
    "Object/Puppet warp",
    "media.paged.draw.command.puppetWarpTool",
    "Draw/Distort and warp/Puppet warp",
  ),
  row(
    "Object/Expand appearance",
    "media.paged.draw.command.expandAppearance",
    "Draw/Expand appearance",
  ),
  submenu("Object/Perspective", "Draw/Perspective"),
  row(
    "Object/Rasterize…",
    "media.paged.draw.command.rasterizeOptions",
    "Draw/Rasterize…",
  ),
  submenu("Object/Transform", "Object/Transform"),
  row(
    "Object/Bring to front",
    "paged.object.bringToFront",
    "Object/Arrange/Bring to front",
  ),
  row(
    "Object/Bring forward",
    "paged.object.bringForward",
    "Object/Arrange/Bring forward",
  ),
  row(
    "Object/Send backward",
    "paged.object.sendBackward",
    "Object/Arrange/Send backward",
  ),
  row(
    "Object/Send to back",
    "paged.object.sendToBack",
    "Object/Arrange/Send to back",
  ),
  row("Object/Group", "paged.object.group", "Object/Group"),
  row("Object/Ungroup", "paged.object.ungroup", "Object/Ungroup"),
  row(
    "Object/Select parent group",
    "paged.object.selectParentGroup",
    "Object/Select/Select parent group",
  ),
  row(
    "Object/Select next object below",
    "paged.edit.selectBelow",
    "Object/Select/Select next object below",
  ),
  row(
    "Object/Select next object above",
    "paged.edit.selectAbove",
    "Object/Select/Select next object above",
  ),
  row(
    "Object/Nudge left",
    "paged.object.nudgeLeft",
    "Object/Transform/Nudge left",
  ),
  row(
    "Object/Nudge right",
    "paged.object.nudgeRight",
    "Object/Transform/Nudge right",
  ),
  row("Object/Nudge up", "paged.object.nudgeUp", "Object/Transform/Nudge up"),
  row(
    "Object/Nudge down",
    "paged.object.nudgeDown",
    "Object/Transform/Nudge down",
  ),
  row("Object/Delete", "paged.object.delete", "Object/Delete"),
  submenu("Object/Clipping mask", "Object/Masks/Clipping mask"),
  submenu("Object/Opacity mask", "Object/Masks/Opacity mask"),
  row("Object/Lock", "paged.object.lock", "Object/Lock"),
  row(
    "Object/Unlock all on spread",
    "paged.object.unlockAllOnSpread",
    "Object/Unlock all on spread",
  ),
  row("Object/Hide", "paged.object.hide", "Object/Hide"),
  row(
    "Object/Show all on spread",
    "paged.object.showAllOnSpread",
    "Object/Show all on spread",
  ),
  row(
    "Object/Add constraint…",
    "paged.object.addConstraint",
    "Object/Constraints/Add constraint…",
  ),
  submenu("Object/Effects", "Object/Effects"),
  submenu("Object/Path", "Object/Paths/Path"),
  submenu("Object/Pathfinder", "Object/Paths/Pathfinder"),
  submenu("Object/Type on a path", "Object/Paths/Type on a path"),
  submenu("Object/Stroke", "Object/Paths/Stroke"),
  submenu("Object/Corners", "Object/Paths/Corners"),
  submenu("Object/Appearance", "Object/Appearance"),
  row(
    "Object/Step and repeat…",
    "paged.core.duplicateElements",
    "Object/Transform/Step and repeat…",
  ),
  submenu("Object/Collect for Export", "Object/Collect for export"),
  // Type: typography and stories.
  row("Type/Character…", "paged.panel.show.paged.character", "Type/Character"),
  row("Type/Paragraph…", "paged.panel.show.paged.paragraph", "Type/Paragraph"),
  row("Type/Tabs…", "paged.panel.show.paged.tabs", "Type/Tabs"),
  row(
    "Type/Bullets and numbering…",
    "paged.panel.show.paged.bullets-numbering",
    "Type/Bullets and numbering",
  ),
  row(
    "Type/Paragraph styles",
    "paged.panel.show.paged.paragraph-styles",
    "Type/Paragraph styles",
  ),
  row(
    "Type/Character styles",
    "paged.panel.show.paged.character-styles",
    "Type/Character styles",
  ),
  row("Type/Glyphs…", "paged.panel.show.paged.glyphs", "Type/Glyphs"),
  row(
    "Type/Text variables",
    "paged.panel.show.paged.text-variables",
    "Type/Text variables",
  ),
  row(
    "Type/Set field value…",
    "paged.core.setFieldValue",
    "Type/Set field value…",
  ),
  submenu("Type/Format", "Type/Character formatting", {
    also: ["Type/Paragraph formatting"],
  }),
  row(
    "Type/New index entry…",
    "paged.insert.indexEntry",
    "Insert/Links and references/New index entry…",
  ),
  // Layout: pages, view history and publication setup.
  row("Layout/Add page", "paged.insert.newPage", "Layout/Add page"),
  // "Delete pages 6–7…" is the brief's example: the label names the
  // highlighted folios (a labelFor).
  row("Layout/Delete page", "paged.insert.deletePage", "Layout/Delete pages…"),
  row("Layout/Move page…", "paged.core.movePage", "Layout/Move pages…"),
  row("Layout/New master…", "paged.core.createMaster", "Layout/New master…"),
  row("Layout/First page", "paged.view.firstPage", "Layout/First page"),
  row(
    "Layout/Previous page",
    "paged.view.previousPage",
    "Layout/Previous page",
  ),
  row("Layout/Next page", "paged.view.nextPage", "Layout/Next page"),
  row("Layout/Last page", "paged.view.lastPage", "Layout/Last page"),
  row(
    "Layout/Go back",
    "paged.view.navigateBack",
    "Layout/Back to previous view",
  ),
  row(
    "Layout/Go forward",
    "paged.view.navigateForward",
    "Layout/Forward to next view",
  ),
  row(
    "Layout/Margins and columns…",
    "paged.layout.marginsColumns",
    "Layout/Margins and columns",
  ),
  row(
    "Layout/Ruler guides…",
    "paged.panel.show.paged.guides",
    "Layout/Ruler guides",
  ),
  row(
    "Layout/Create guides…",
    "paged.layout.createGuides",
    "Layout/Create guides…",
  ),
  row(
    "Layout/Numbering and section options…",
    "paged.panel.show.paged.section-options",
    "Layout/Numbering and sections",
  ),
  // View: sixteen top-level view choices. Image's rows move to Image, the stories to Type.
  row(
    "View/Outline view",
    "paged.view.outline",
    "View/Preview options/Outline view",
  ),
  row(
    "View/Overprint Preview",
    "paged.view.overprintPreview",
    "View/Preview options/Overprint preview",
  ),
  row(
    "View/Pixel Preview",
    "paged.view.pixelPreview",
    "View/Preview options/Pixel preview",
  ),
  row("View/Proof view", "paged.view.toggleScreenPreview", "View/Proof view"),
  submenu("View/Perspective grid", "Draw/Perspective/Perspective grid"),
  row(
    "View/Story view",
    "media.paged.doc.command.storyView",
    "Type/Stories/Story view",
  ),
  row(
    "View/Story map",
    "media.paged.doc.command.storyMap",
    "Type/Stories/Story map",
  ),
  row(
    "View/Go to next overset story",
    "media.paged.doc.command.nextOverset",
    "Type/Stories/Go to next overset story",
  ),
  row("View/Zoom in", "paged.view.zoomIn", "View/Zoom in"),
  row("View/Zoom out", "paged.view.zoomOut", "View/Zoom out"),
  row("View/Zoom to 100%", "paged.view.zoom100", "View/100%"),
  row(
    "View/Actual size",
    "paged.view.actualSize",
    "View/Physical size/Standard size",
  ),
  row(
    "View/Calibrated size",
    "paged.view.calibratedSize",
    "View/Physical size/Print size",
  ),
  row("View/Fit page in window", "paged.view.fitPage", "View/Fit page"),
  row("View/Fit spread in window", "paged.view.fitSpread", "View/Fit spread"),
  row(
    "View/Fit selection in window",
    "paged.view.fitSelection",
    "View/Fit selection",
  ),
  row("View/Fit document", "paged.view.zoomFit", "View/Fit document"),
  row(
    "View/Calibrate screen size…",
    "paged.view.calibrateScreen",
    "View/Physical size/Calibrate screen…",
  ),
  row(
    "View/Go to object tree",
    "paged.view.objectTree",
    "View/Go to object tree",
  ),
  submenu("View/Rotate view", "View/Rotate view"),
  submenu("View/Editing aids", "View/Editing aids"),
  row(
    "View/Show heading anchors",
    "paged.view.toggleHeadingAnchors",
    "View/Editing aids/Show heading anchors",
  ),
  row(
    "View/Show issue markers",
    "paged.view.toggleIssueMarkers",
    "View/Editing aids/Show issue markers",
  ),
  row("View/X-Ray", "paged.view.toggleXray", "View/Diagnostics/X-Ray"),
  row(
    "View/Typography debugger",
    "paged.view.toggleTypographyDebugger",
    "View/Diagnostics/Typography debugger",
  ),
  row(
    "View/Snap to points",
    "paged.view.toggleSnapToPoints",
    "View/Grids and snapping/Snap to points",
  ),
  row(
    "View/Smart guides",
    "paged.view.smartGuides",
    "View/Grids and snapping/Smart guides",
  ),
  row(
    "View/Show grid",
    "paged.view.showGrid",
    "View/Grids and snapping/Show grid",
  ),
  row(
    "View/Snap to grid",
    "paged.view.snapToGrid",
    "View/Grids and snapping/Snap to grid",
  ),
  row(
    "View/Show pixel grid",
    "paged.view.pixelGrid",
    "View/Grids and snapping/Show pixel grid",
  ),
  row(
    "View/Snap to pixel",
    "paged.view.snapToPixel",
    "View/Grids and snapping/Snap to pixel",
  ),
  row(
    "View/Guides & grid preferences…",
    "paged.view.guidesAndGridPreferences",
    "View/Grids and snapping/Guides and grid preferences…",
  ),
  row(
    "View/Slide Sorter",
    "media.paged.slide.command.slideSorter",
    "Presentations/Slide sorter",
  ),
  row(
    "View/Slide Master",
    "media.paged.slide.command.slideMaster",
    "Presentations/Slide master",
  ),
  row(
    "View/Focus workspace",
    "paged.view.focusWorkspace",
    "View/Focus workspace",
  ),
  row(
    "View/Slices from guides",
    "media.paged.image.command.slicesFromGuides",
    "Image/Slices, notes and counts/Slices from guides",
  ),
  row(
    "View/Delete all slices",
    "media.paged.image.command.clearSlices",
    "Image/Slices, notes and counts/Delete all slices",
  ),
  row(
    "View/Delete all notes",
    "media.paged.image.command.clearNotes",
    "Image/Slices, notes and counts/Delete all notes",
  ),
  row(
    "View/Clear count",
    "media.paged.image.command.clearCount",
    "Image/Slices, notes and counts/Clear count",
  ),
  row(
    "View/New count group",
    "media.paged.image.command.newCountGroup",
    "Image/Slices, notes and counts/New count group",
  ),
  row(
    "View/Clear ruler",
    "media.paged.image.command.clearRuler",
    "Image/Image guides and rulers/Clear image ruler",
  ),
  row(
    "View/Show guides",
    "media.paged.image.command.toggleGuides",
    "Image/Image guides and rulers/Show image guides",
  ),
  row(
    "View/Lock guides",
    "media.paged.image.command.toggleLockGuides",
    "Image/Image guides and rulers/Lock image guides",
  ),
  row(
    "View/Snap to guides",
    "media.paged.image.command.toggleSnapGuides",
    "Image/Image guides and rulers/Snap to image guides",
  ),
  row(
    "View/Clear guides",
    "media.paged.image.command.clearGuides",
    "Image/Image guides and rulers/Clear image guides",
  ),
  row(
    "View/New guide…",
    "media.paged.image.command.newGuide",
    "Image/Image guides and rulers/New image guide…",
  ),
  submenu("View/Rulers", "Image/Image guides and rulers/Ruler units"),
  // Plugins: one directory per module.
  submenu("Animations", "Presentations/Animations"),
  submenu("Data", "Data"),
  submenu("Design", "Presentations/Themes"),
  // Doc and Pdf offer panels only today (Plugins ▸ Doc, Plugins ▸ Pdf): the
  // name is their directory's, which their first own row will register.
  submenu("Doc", "Documents"),
  submenu("Draw", "Draw"),
  submenu("Image", "Image"),
  submenu("Pdf", "PDF"),
  submenu("Sheet", "Spreadsheets"),
  submenu("Slide", "Presentations/Slide editing"),
  submenu("Slide Show", "Presentations/Presenting"),
  submenu("Web", "Web"),
  // Window: panel discovery and workspace recovery.
  section("Window/Workspace", "Window/Workspace"),
  row("Window/Comments", "paged.panel.show.paged.comments", "Window/Comments"),
  row(
    "Window/Document map",
    "paged.panel.show.paged.document-map",
    "Window/Document map",
  ),
  row("Window/Layers", "paged.panel.show.paged.layers", "Window/Layers"),
  row("Window/Library", "paged.panel.show.paged.library", "Window/Library"),
  row("Window/Links", "paged.panel.show.paged.links", "Window/Links"),
  row("Window/Pages", "paged.panel.show.paged.pages", "Window/Pages"),
  row(
    "Window/Properties",
    "paged.panel.show.paged.properties",
    "Window/Properties",
  ),
  row("Window/Stories", "paged.panel.show.paged.stories", "Window/Stories"),
  section("Window/Panels", "Window/Find panel…"),
  submenu("Window/Color", "Window/Color"),
  submenu("Window/Styles", "Window/Styles"),
  submenu("Window/Type & Tables", "Window/Type and tables"),
  submenu("Window/Object & Layout", "Window/Pages and layout", {
    also: ["Window/Objects and images"],
  }),
  submenu("Window/Interactive", "Window/Interactive"),
  submenu("Window/Output", "Window/Output and review"),
  submenu("Window/Utilities", "Window/Find panel…"),
  // Help: command search, documentation and support.
  row("Help/Search commands…", "paged.palette.toggle", "Help/Search commands…"),
  row("Help/Documentation", "paged.help.docs", "Help/Documentation"),
  row(
    "Help/IDML format reference",
    "paged.help.idmlReference",
    "Help/IDML format reference",
  ),
  row(
    "Help/Keyboard shortcuts",
    "paged.panel.show.paged.keyboard-shortcuts",
    "Help/Keyboard shortcuts",
  ),
  row(
    "Help/Report an issue…",
    "paged.help.reportIssue",
    "Help/Report an issue…",
  ),
  row("Help/About", "paged.help.version", "Help/About Paged…"),
  // Draw, the contextual menu of the drawing editor (its permanent home is Plugins ▸ Draw).
  submenu("Draw/Blend", "Draw/Blend"),
  submenu("Draw/Compound path", "Draw/Compound path"),
  submenu("Draw/Graphic style", "Draw/Graphic style"),
  submenu("Draw/Live paint", "Draw/Live paint"),
  submenu("Draw/Objects on path", "Draw/Objects on path"),
  submenu("Draw/Path", "Draw/Path"),
  submenu("Draw/Pattern", "Draw/Pattern"),
  row(
    "Draw/Update linked recipes",
    "media.paged.draw.command.updateLinkedRecipes",
    "Draw/Update linked recipes",
  ),
  submenu("Draw/Repeat", "Draw/Repeat"),
  submenu("Draw/Stroke", "Draw/Stroke"),
  submenu("Draw/Symbol", "Draw/Symbol"),
  submenu("Draw/Type on a path", "Draw/Type on a path"),
  row(
    "Draw/Image trace…",
    "media.paged.draw.command.imageTraceOptions",
    "Draw/Trace image…",
  ),
  row(
    "Draw/Re-trace image",
    "media.paged.draw.command.retraceImage",
    "Draw/Trace image…",
  ),
  row(
    "Draw/Text to vector…",
    "media.paged.draw.command.textToVectorOptions",
    "Draw/Text to vector…",
  ),
  submenu("Draw/Type", "Draw/Path/Create outlines"),
];

/** Chapter 33's submenu details that name a row's own destination, where
 *  its submenu's move alone would not place it. */
export const BRIEF_MENU_DETAILS: readonly MenuMove[] = [
  // The 23 former Type ▸ Format actions, by text scope and section.
  row("Type/Format/Bold", "paged.text.bold", "Type/Character formatting/Bold", {
    section: "Emphasis",
  }),
  row(
    "Type/Format/Italic",
    "paged.text.italic",
    "Type/Character formatting/Italic",
    { section: "Emphasis" },
  ),
  row(
    "Type/Format/Underline",
    "paged.text.underline",
    "Type/Character formatting/Underline",
    { section: "Emphasis" },
  ),
  row(
    "Type/Format/Strikethrough",
    "paged.text.strikethrough",
    "Type/Character formatting/Strikethrough",
    { section: "Emphasis" },
  ),
  row(
    "Type/Format/All caps",
    "paged.text.allCaps",
    "Type/Character formatting/All caps",
    { section: "Case and position" },
  ),
  row(
    "Type/Format/Small caps",
    "paged.text.smallCaps",
    "Type/Character formatting/Small caps",
    { section: "Case and position" },
  ),
  row(
    "Type/Format/Subscript",
    "paged.text.subscript",
    "Type/Character formatting/Subscript",
    { section: "Case and position" },
  ),
  row(
    "Type/Format/Superscript",
    "paged.text.superscript",
    "Type/Character formatting/Superscript",
    { section: "Case and position" },
  ),
  row(
    "Type/Format/Increase font size",
    "paged.text.growFont",
    "Type/Character formatting/Increase font size",
    { section: "Size and tracking" },
  ),
  row(
    "Type/Format/Decrease font size",
    "paged.text.shrinkFont",
    "Type/Character formatting/Decrease font size",
    { section: "Size and tracking" },
  ),
  row(
    "Type/Format/Increase tracking",
    "paged.text.increaseTracking",
    "Type/Character formatting/Increase tracking",
    { section: "Size and tracking" },
  ),
  row(
    "Type/Format/Decrease tracking",
    "paged.text.decreaseTracking",
    "Type/Character formatting/Decrease tracking",
    { section: "Size and tracking" },
  ),
  row(
    "Type/Format/Align left",
    "paged.text.alignLeft",
    "Type/Paragraph formatting/Align left",
    { section: "Alignment" },
  ),
  row(
    "Type/Format/Align center",
    "paged.text.alignCenter",
    "Type/Paragraph formatting/Align center",
    { section: "Alignment" },
  ),
  row(
    "Type/Format/Align right",
    "paged.text.alignRight",
    "Type/Paragraph formatting/Align right",
    { section: "Alignment" },
  ),
  row(
    "Type/Format/Justify",
    "paged.text.justify",
    "Type/Paragraph formatting/Justify",
    { section: "Alignment" },
  ),
  row(
    "Type/Format/Increase indent",
    "paged.text.increaseIndent",
    "Type/Paragraph formatting/Increase indent",
    { section: "Indents" },
  ),
  row(
    "Type/Format/Decrease indent",
    "paged.text.decreaseIndent",
    "Type/Paragraph formatting/Decrease indent",
    { section: "Indents" },
  ),
  row(
    "Type/Format/Line spacing 1",
    "paged.text.lineSpacing1",
    "Type/Paragraph formatting/Line spacing 1",
    { section: "Line spacing" },
  ),
  row(
    "Type/Format/Line spacing 1.5",
    "paged.text.lineSpacing15",
    "Type/Paragraph formatting/Line spacing 1.5",
    { section: "Line spacing" },
  ),
  row(
    "Type/Format/Line spacing 2",
    "paged.text.lineSpacing2",
    "Type/Paragraph formatting/Line spacing 2",
    { section: "Line spacing" },
  ),
  row(
    "Type/Format/Increase leading",
    "paged.text.increaseLeading",
    "Type/Paragraph formatting/Increase leading",
    { section: "Line spacing" },
  ),
  row(
    "Type/Format/Decrease leading",
    "paged.text.decreaseLeading",
    "Type/Paragraph formatting/Decrease leading",
    { section: "Line spacing" },
  ),
  // Window ▸ Object & Layout, split in two shorter directories.
  row(
    "Window/Object & Layout/Artboards",
    "paged.panel.show.paged.artboards",
    "Window/Pages and layout/Artboards",
  ),
  row(
    "Window/Object & Layout/Document setup",
    "paged.file.publicationSetup",
    "File/Publication setup…",
  ),
  row(
    "Window/Object & Layout/Guides",
    "paged.panel.show.paged.guides",
    "Window/Pages and layout/Guides",
  ),
  row(
    "Window/Object & Layout/Layout variants",
    "paged.panel.show.paged.variants",
    "Window/Pages and layout/Layout variants",
  ),
  row(
    "Window/Object & Layout/Margins and columns",
    "paged.layout.marginsColumns",
    "Layout/Margins and columns",
  ),
  row(
    "Window/Object & Layout/Master options",
    "paged.panel.show.paged.master-options",
    "Window/Pages and layout/Master options",
  ),
  row(
    "Window/Object & Layout/Master pages",
    "paged.panel.show.paged.master-pages",
    "Window/Pages and layout/Master pages",
  ),
  row(
    "Window/Object & Layout/Navigator",
    "paged.panel.show.paged.navigator",
    "Window/Pages and layout/Navigator",
  ),
  row(
    "Window/Object & Layout/Numbering and section options",
    "paged.panel.show.paged.section-options",
    "Window/Pages and layout/Numbering and section options",
  ),
  // Page list and Spreads are views of the Pages module (Direct Layout
  // PN-2; their panel ids are aliases of `paged.pages`).
  row(
    "Window/Object & Layout/Page list",
    "paged.panel.show.paged.pages",
    "Window/Pages",
  ),
  row(
    "Window/Object & Layout/Spreads",
    "paged.panel.show.paged.pages",
    "Window/Pages",
  ),
  row(
    "Window/Object & Layout/Align",
    "paged.panel.show.paged.align",
    "Window/Objects and images/Align",
  ),
  row(
    "Window/Object & Layout/Anchored object",
    "paged.panel.show.paged.anchored",
    "Window/Objects and images/Anchored object",
  ),
  row(
    "Window/Object & Layout/Appearance",
    "paged.panel.show.paged.appearance",
    "Window/Objects and images/Appearance",
  ),
  row(
    "Window/Object & Layout/Effects",
    "paged.panel.show.paged.effects",
    "Window/Objects and images/Effects",
  ),
  row(
    "Window/Object & Layout/Frame fitting",
    "paged.panel.show.paged.frame-fitting",
    "Window/Objects and images/Frame fitting",
  ),
  row(
    "Window/Object & Layout/Generate image",
    "paged.panel.show.paged.generate-image",
    "Window/Objects and images/Generate image",
  ),
  row(
    "Window/Object & Layout/Object",
    "paged.panel.show.paged.object-transform",
    "Window/Objects and images/Object",
  ),
  row(
    "Window/Object & Layout/Object options",
    "paged.panel.show.paged.object-options",
    "Window/Objects and images/Object options",
  ),
  row(
    "Window/Object & Layout/Pathfinder",
    "paged.panel.show.paged.pathfinder",
    "Window/Objects and images/Pathfinder",
  ),
  row(
    "Window/Object & Layout/Picture adjustments",
    "paged.panel.show.paged.picture-adjustments",
    "Window/Objects and images/Picture adjustments",
  ),
  row(
    "Window/Object & Layout/Stroke",
    "paged.panel.show.paged.stroke",
    "Window/Objects and images/Stroke",
  ),
  row(
    "Window/Object & Layout/Text wrap",
    "paged.panel.show.paged.text-wrap",
    "Window/Objects and images/Text wrap",
  ),
  row(
    "Window/Object & Layout/Transparency",
    "paged.panel.show.paged.transparency",
    "Window/Objects and images/Transparency",
  ),
  // The former Window ▸ Utilities entries, distributed by task; each keeps its name as a finder alias.
  row(
    "Window/Utilities/Actions",
    "paged.panel.show.paged.actions",
    "Window/Data and automation/Actions",
    { terms: ["Record", "replay", "skipped edits"] },
  ),
  row(
    "Window/Utilities/AI assistant",
    "paged.panel.show.paged.ai-assistant",
    "Search commands/Ask assistant",
  ),
  row(
    "Window/Utilities/Attributes",
    "paged.panel.show.paged.attributes",
    "Window/Properties/Output",
  ),
  row(
    "Window/Utilities/Compatibility report",
    "paged.panel.show.paged.import-report",
    "Window/Output and review/Import report",
    { terms: ["Compatibility report", "import loss", "IDML warning"] },
  ),
  row(
    "Window/Utilities/Control",
    "paged.panel.show.paged.control",
    "Edit/Settings/Customize quick controls",
    { terms: ["Control", "toolbar", "pinned geometry"] },
  ),
  row(
    "Window/Utilities/Data",
    "paged.panel.show.paged.data",
    "Window/Data and automation/Records table",
    { terms: ["Data", "filters", "published records"] },
  ),
  row(
    "Window/Utilities/History",
    "paged.panel.show.paged.history",
    "Edit/History",
    { also: ["Window/Diagnostics/History"] },
  ),
  row(
    "Window/Utilities/Info",
    "paged.panel.show.paged.info",
    "Window/Properties/Selection details",
    { terms: ["Info", "coordinates", "word count"] },
  ),
  row(
    "Window/Utilities/Inspector",
    "paged.panel.show.paged.inspector",
    "Window/Properties/All properties and bindings",
    { terms: ["Inspector", "property paths", "inheritance"] },
  ),
  row(
    "Window/Utilities/Journal",
    "paged.panel.show.paged.journal",
    "Help/Diagnostics/Journal",
    { also: ["Window/Diagnostics/Journal"] },
  ),
  row(
    "Window/Utilities/Keyboard shortcuts",
    "paged.panel.show.paged.keyboard-shortcuts",
    "Help/Keyboard shortcuts",
    { also: ["Edit/Settings/Shortcuts"] },
  ),
  row(
    "Window/Utilities/Models",
    "paged.panel.show.paged.models",
    "Edit/Settings/Models",
    { terms: ["Model storage", "installation", "execution location"] },
  ),
  row(
    "Window/Utilities/Object tree",
    "paged.panel.show.paged.tree",
    "View/Go to object tree",
    { also: ["Window/Document map/Objects"] },
  ),
  // The Outline is the Document map's Headings (Direct Layout PN-2): its
  // old name finds the deep link that opens the map on them (15.04).
  row(
    "Window/Utilities/Outline",
    "paged.documentMap.headings",
    "Window/Document map/Headings",
    { terms: ["Outline", "structure", "headings"] },
  ),
  row(
    "Window/Utilities/Problems",
    "paged.panel.show.paged.problems",
    "Window/Diagnostics/Activity and errors",
    { terms: ["Problems", "failed commands and saves"] },
  ),
  row(
    "Window/Utilities/Review",
    "paged.panel.show.paged.review-inspector",
    "Window/Output and review/Review",
  ),
  row(
    "Window/Utilities/Script",
    "paged.panel.show.paged.script-editor",
    "Window/Data and automation/Script",
    { terms: ["Script", "JavaScript", "automation"] },
  ),
  row(
    "Window/Utilities/Template",
    "paged.panel.show.paged.template",
    "Window/Data and automation/Template",
    { terms: ["Authoring", "editable fields", "limits and locks"] },
  ),
  row(
    "Window/Utilities/Template form",
    "paged.panel.show.paged.template.form",
    "Window/Data and automation/Template form",
  ),
  row(
    "Window/Utilities/Typography debugger",
    "paged.panel.show.paged.typography",
    "View/Diagnostics/Typography debugger",
    { terms: ["Why this break", "line spacing", "composition"] },
  ),
  row(
    "Window/Utilities/X-Ray",
    "paged.panel.show.paged.xray",
    "View/Diagnostics/X-Ray",
    { terms: ["Explain this", "source", "override", "inheritance"] },
  ),
];

/** Rows chapter 33's group tables name anew as their submenu moves
 *  ("File › Other formats: SVG page… · SVG selection… · Asset export…"),
 *  where the submenu's move alone would keep the old words. */
export const BRIEF_GROUP_RENAMES: readonly MenuMove[] = [
  row(
    "File/Export/SVG (page)…",
    "paged.file.exportSvgPage",
    "File/Other formats/SVG page…",
  ),
  row(
    "File/Export/SVG (selection)…",
    "paged.file.exportSvgSelection",
    "File/Other formats/SVG selection…",
  ),
  row(
    "File/Export/Asset Export…",
    "paged.file.assetExport",
    "File/Other formats/Asset export…",
  ),
  // "Move the Appearance opener into Appearance", then "Add fill, Add
  // stroke and Clear appearance".
  row(
    "Object/Effects/Appearance…",
    "paged.panel.show.paged.appearance",
    "Object/Appearance/Appearance…",
  ),
  row(
    "Object/Appearance/Clear",
    "paged.appearance.clear",
    "Object/Appearance/Clear appearance",
  ),
  // "Use sentence case."
  row(
    "Object/Collect for Export/As Multiple Assets",
    "paged.assetExport.collectMultiple",
    "Object/Collect for export/As multiple assets",
  ),
  row(
    "Object/Collect for Export/As Single Asset",
    "paged.assetExport.collectSingle",
    "Object/Collect for export/As single asset",
  ),
];

/** Rows the editor added after chapter 33, each at the address its own
 *  decision gives it. */
export const HOST_MENU_ADDITIONS: readonly MenuMove[] = [
  // The Settings window (editor ADR 1252; the brief's 12.01).
  row("Edit/Settings…", "paged.settings.open", "Edit/Settings/All settings…"),
  // The Direct Layout body's workspace rows (SH-1, SH-2), set into the
  // chooser the brief's chapter 33 makes of Window ▸ Workspace: Find
  // panel… replaces the Panels heading, Reset current workspace… sits at
  // the bottom.
  row("Window/All panels…", "paged.workspace.allPanels", "Window/Find panel…"),
  row(
    "Window/Workspace/Save workspace as…",
    "paged.workspace.saveAs",
    "Window/Workspace/Save workspace as…",
  ),
  row(
    "Window/Workspace/Rename workspace…",
    "paged.workspace.rename",
    "Window/Workspace/Rename workspace…",
  ),
  row(
    "Window/Workspace/Delete workspace",
    "paged.workspace.delete",
    "Window/Workspace/Delete workspace",
  ),
  row(
    "Window/Undo workspace change",
    "paged.workspace.undo",
    "Window/Workspace/Undo workspace change",
  ),
  row(
    "Window/Redo workspace change",
    "paged.workspace.redo",
    "Window/Workspace/Redo workspace change",
  ),
  row(
    "Window/Move panel…",
    "paged.workspace.movePanel",
    "Window/Workspace/Move panel…",
  ),
  row(
    "Window/Workspace/Reset workspace…",
    "paged.workspace.reset",
    "Window/Reset current workspace…",
  ),
  row(
    "View/Focus workspace options…",
    "paged.view.focusWorkspaceOptions",
    "View/Focus workspace options…",
  ),
  // Several documents in one window (editor ADR 1250).
  row(
    "Window/Documents/Next document",
    "paged.document.next",
    "Window/Documents/Next document",
  ),
  row(
    "Window/Documents/Previous document",
    "paged.document.previous",
    "Window/Documents/Previous document",
  ),
  // The rows chapter 08 adds beside the moves (08.01, 08.03, 08.04,
  // 08.06, 08.10): a second route to a panel or command already in the
  // menus, or a new action.
  row(
    "File/Export center",
    "paged.panel.show.paged.export-center",
    "File/Export center",
  ),
  row("Insert/Place image…", "paged.insert.placeImage", "Insert/Place image…"),
  row("Object/Align", "paged.panel.show.paged.align", "Object/Align"),
  row(
    "Object/Frame fitting",
    "paged.panel.show.paged.frame-fitting",
    "Object/Frame fitting",
  ),
  row(
    "Object/Text wrap",
    "paged.panel.show.paged.text-wrap",
    "Object/Text wrap",
  ),
  row(
    "Layout/Master pages",
    "paged.panel.show.paged.master-pages",
    "Layout/Master pages",
  ),
  row(
    "Layout/Document setup",
    "paged.file.publicationSetup",
    "Layout/Document setup",
  ),
  row(
    "Help/Guides/Scripting the editor",
    "paged.help.topic.scripting",
    "Help/Guides/Scripting the editor",
  ),
  row(
    "Help/Guides/Templates and fields",
    "paged.help.topic.templates",
    "Help/Guides/Templates and fields",
  ),
  row(
    "Help/Guides/Built-in modules",
    "paged.help.topic.plugins",
    "Help/Guides/Built-in modules",
  ),
  row(
    "Help/Diagnostics/Activity and errors",
    "paged.panel.show.paged.problems",
    "Help/Diagnostics/Activity and errors",
  ),
  row(
    "Help/Copy version details",
    "paged.help.copyVersion",
    "Help/Copy version details",
  ),
  // Direct Layout 13.11 — Save a working copy; the studies call it "Save a copy…".
  row("File/Save a copy…", "paged.file.saveCopy", "File/Save a copy…"),
  // Direct Layout 15.01 — the Thumbnails' Append, beside Add page.
  row("Layout/Append page", "paged.insert.appendPage", "Layout/Append page"),
  // Direct Layout 18.05 — the document's settings in one dialog.
  row(
    "File/Publication setup…",
    "paged.file.publicationSetup",
    "File/Publication setup…",
  ),
  // Direct Layout 08.05 — the text's own values back to its styles'.
  row(
    "Type/Clear local overrides",
    "paged.text.clearLocalOverrides",
    "Type/Clear local overrides",
  ),
  // Direct Layout 12.15 — the view-scale rows under their names before
  // ADR 1201 D-12's amendment of 2026-12-18.
  row(
    "View/Physical size/Size at 96 CSS px per inch",
    "paged.view.actualSize",
    "View/Physical size/Standard size",
  ),
  row(
    "View/Physical size/Calibrated size",
    "paged.view.calibratedSize",
    "View/Physical size/Print size",
  ),
];

/** The whole table: the entries, the details, the group tables' new
 *  names, then the editor's additions. */
export const MENU_MIGRATION: readonly MenuMove[] = [
  ...BRIEF_MENU_ENTRIES,
  ...BRIEF_MENU_DETAILS,
  ...BRIEF_GROUP_RENAMES,
  ...HOST_MENU_ADDITIONS,
];

const byFrom = new Map(MENU_MIGRATION.map((m) => [m.from, m]));

/** Every address the table sends a row to (its `to` and `also`), and the
 *  submenus it sends rows into. */
const destinations = new Set(
  MENU_MIGRATION.flatMap((m) => [m.to, ...(m.also ?? [])]),
);
const destinationMenus = MENU_MIGRATION.filter((m) => m.kind === "submenu")
  .flatMap((m) => [m.to, ...(m.also ?? [])])
  .map((to) => `${to}/`);

/** Whether `address` is where the table sends a row: a row's destination,
 *  or a row inside a submenu's. */
export function isMenuDestination(address: string): boolean {
  return (
    destinations.has(address) ||
    destinationMenus.some((menu) => address.startsWith(menu))
  );
}

/** The table's entry for an old address, if it lists that address. */
export function menuMoveOf(address: string): MenuMove | undefined {
  return byFrom.get(address);
}

/**
 * Where the brief sends an address: its own entry, else its nearest
 * submenu's move applied to the rest of the path
 * (`Object/Clipping mask/Make` → `Object/Masks/Clipping mask/Make`).
 * Null when the table names neither the address nor a submenu above it.
 */
export function proposedAddress(address: string): string | null {
  const own = byFrom.get(address);
  if (own) return own.to;
  // A row that moved (MN-3) is where the table sends it.
  if (isMenuDestination(address)) return address;
  const segments = address.split("/");
  for (let n = segments.length - 1; n > 0; n--) {
    const parent = byFrom.get(segments.slice(0, n).join("/"));
    if (parent?.kind === "submenu")
      return [parent.to, ...segments.slice(n)].join("/");
  }
  return null;
}

/** The editor's own rows that the brief moves: every placed route whose
 *  proposed address differs from its address, with both. */
export function hostMenuMoves(): Array<{
  command: string;
  from: string;
  to: string;
}> {
  const moves = [];
  for (const route of menuPlacements()) {
    const from = routeAddress(route);
    const to = proposedAddress(from);
    if (to !== null && to !== from)
      moves.push({ command: route.command, from, to });
  }
  return moves;
}

/** A menu path as the menu shows it in each locale, segment by segment
 *  through the menu's own words (`menu.<segment>`): "Edit › Go to page…",
 *  "Bearbeiten › Gehe zu Seite …". One entry per distinct spelling. */
export function menuPathAliases(
  path: string,
  locales: readonly Strings[],
): string[] {
  const segments = path.split("/").filter(Boolean);
  const out = new Set<string>();
  for (const strings of locales)
    out.add(segments.map((s) => menuLabel(strings, s)).join(" › "));
  return [...out];
}

/** The addresses a command's row had before the brief moved it. */
export function formerAddressesOf(command: string): string[] {
  return MENU_MIGRATION.filter(
    (m) => m.command === command && m.to !== m.from,
  ).map((m) => m.from);
}

/**
 * What search should also find a command by (MN-2): each address its row
 * had before a move, in every locale, and the brief's extra words for it.
 */
export function menuSearchAliases(
  command: string,
  locales: readonly Strings[],
): string[] {
  const out = new Set<string>();
  for (const m of MENU_MIGRATION) {
    if (m.command !== command) continue;
    if (m.to !== m.from)
      for (const alias of menuPathAliases(m.from, locales)) out.add(alias);
    for (const term of m.terms ?? []) out.add(term);
  }
  return [...out];
}
