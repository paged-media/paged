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

// The words of the menus the brief's chapter 08 gives the editor (editor ADR
// 1248, Direct Layout MN-3): the labels and submenus of the placement
// tables, the Window menu's categories and the plug-in directories. The bar
// shows each path segment through them (`menuLabel`). The words of the
// routes they replaced stay defined where they were: search finds a moved
// row by its old path in every language (`menuSearchAliases`).
//
// A segment is a row's public address and keeps its spelling; the words may
// differ from it, so one thing has one name on every route (UX review,
// 2026-12-24): Document setup…, Keyboard shortcuts, All panels….

import { defineMessages } from "@paged-media/strings";

defineMessages("menu", {
  "Open…": "Open…",
  "Open by format": "Open by format",
  "PDF…": "PDF…",
  Save: "Save",
  "Place image…": "Place image…",
  "Import artwork": "Import artwork",
  "Export PDF…": "Export PDF…",
  "Export IDML copy…": "Export IDML copy…",
  "Other formats": "Other formats",
  "SVG page…": "SVG page…",
  "SVG selection…": "SVG selection…",
  "Asset export…": "Asset export…",
  "Export center": "Export center",
  "Run document command…": "Run document command…",
  Application: "Application",
  "Keep modifier hints visible": "Keep modifier hints visible",
  "Customize quick controls": "Customize quick controls",
  Shortcuts: "Keyboard shortcuts",
  "Document setup": "Document setup…",
  Publication: "Publication",
  "More shapes": "More shapes",
  "Table…": "Table…",
  "Star…": "Star…",
  "Story elements": "Story elements",
  Footnote: "Footnote",
  Endnote: "Endnote",
  "Links and references": "Links and references",
  "Bookmark…": "Bookmark…",
  "Cross-reference…": "Cross-reference…",
  "Fields and data": "Fields and data",
  "Barcode…": "Barcode…",
  Arrange: "Arrange",
  Select: "Select",
  "Frame fitting": "Frame fitting",
  "Text wrap": "Text wrap",
  "Clear appearance": "Clear appearance",
  Masks: "Masks",
  Constraints: "Constraints",
  "Collect for export": "Collect for export",
  "As multiple assets": "As multiple assets",
  "As single asset": "As single asset",
  Character: "Character",
  Paragraph: "Paragraph",
  Tabs: "Tabs",
  "Bullets and numbering": "Bullets and numbering",
  "Character formatting": "Character formatting",
  Emphasis: "Emphasis",
  "Clear local overrides": "Clear local overrides",
  "Case and position": "Case and position",
  "Size and tracking": "Size and tracking",
  "Paragraph formatting": "Paragraph formatting",
  Alignment: "Alignment",
  Indents: "Indents",
  Lists: "Lists",
  "Line spacing": "Line spacing",
  Glyphs: "Glyphs",
  "Back to previous view": "Back to previous view",
  "Forward to next view": "Forward to next view",
  "Move pages…": "Move pages…",
  "Delete pages…": "Delete pages…",
  "Master pages": "Master pages",
  "Numbering and sections": "Numbering and sections",
  "Preview options": "Preview options",
  "Overprint preview": "Overprint preview",
  "Pixel preview": "Pixel preview",
  "Fit page": "Fit page",
  "Fit spread": "Fit spread",
  "Fit selection": "Fit selection",
  "Physical size": "Physical size",
  "Size at 96 CSS px per inch": "Size at 96 CSS px per inch",
  "100%": "100%",
  "Standard size": "Standard size",
  "Print size": "Print size",
  "Calibrate screen…": "Calibrate screen…",
  "Show issue markers": "Show issue markers",
  "Grids and snapping": "Grids and snapping",
  "Guides and grid preferences…": "Guides and grid preferences…",
  Diagnostics: "Diagnostics",
  "Find panel…": "All panels…",
  "Reset current workspace…": "Reset current workspace…",
  "Search commands…": "Search commands…",
  Guides: "Guides",
  "Scripting the editor": "Scripting the editor",
  "Templates and fields": "Templates and fields",
  "Built-in modules": "Built-in modules",
  Journal: "Journal",
  "Activity and errors": "Activity and errors",
  "Copy version details": "Copy version details",
  "About Paged…": "About Paged…",
  Data: "Data",
  "Type and tables": "Type and tables",
  "Pages and layout": "Pages and layout",
  "Objects and images": "Objects and images",
  "Data and automation": "Data and automation",
  "Output and review": "Output and review",
  Presentations: "Presentations",
  Spreadsheets: "Spreadsheets",
  Documents: "Documents",
  PDF: "PDF",
  "Next document": "Next document",
  "Previous document": "Previous document",
  "Open documents": "Open documents",
});
