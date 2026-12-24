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

// The File menu's routes: where each command's row sits (editor ADR 1248;
// Direct Layout MN-1, moved to the brief's 08.01 by MN-3). Open, save,
// place and deliver.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const FILE_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.file.newDialog",
    path: "File",
    label: "New document…",
    order: 5,
    group: "open",
  },
  {
    command: "paged.file.newFromBrief",
    path: "File",
    label: "New from a brief…",
    order: 6,
    group: "open",
  },
  {
    command: "paged.file.openIdml",
    path: "File",
    label: "Open…",
    order: 10,
    group: "open",
  },
  {
    command: "paged.file.openRecent",
    path: "File",
    label: "Open recent…",
    order: 12,
    group: "open",
  },
  {
    command: "paged.template.openAsTemplate",
    path: "File",
    label: "Open as template…",
    order: 14,
    group: "open",
  },
  {
    command: "paged.file.openPdf",
    path: "File/Open by format",
    label: "PDF…",
    order: 16,
    group: "open",
    formerPaths: ["File/Open PDF…"],
  },
  {
    command: "paged.file.savePaged",
    path: "File",
    label: "Save",
    order: 30,
    group: "save",
    aliases: ["Save (.paged)"],
    formerPaths: ["File/Save (.paged)"],
  },
  {
    // Direct Layout 13.11 — a copy where the person chooses.
    command: "paged.file.saveCopy",
    path: "File",
    label: "Save a copy…",
    order: 32,
    group: "save",
  },
  {
    command: "paged.file.close",
    path: "File",
    label: "Close",
    order: 34,
    group: "save",
  },
  {
    command: "paged.insert.placeImage",
    path: "File",
    label: "Place image…",
    order: 40,
    group: "place",
    icon: "tool-rectangleFrame",
    formerPaths: ["File/Place…"],
  },
  {
    command: "paged.file.importSvg",
    path: "File/Import artwork",
    label: "SVG…",
    order: 41,
    group: "place",
    formerPaths: ["File/Import/SVG…"],
  },
  {
    command: "paged.file.exportPdf",
    path: "File",
    label: "Export PDF…",
    order: 50,
    group: "produce",
    icon: "ui-export",
  },
  {
    command: "paged.file.saveAsIdml",
    path: "File",
    label: "Export IDML copy…",
    order: 51,
    group: "produce",
    aliases: ["Save As IDML"],
    formerPaths: ["File/Save As IDML…"],
  },
  {
    command: "paged.file.exportSvgPage",
    path: "File/Other formats",
    label: "SVG page…",
    order: 55,
    group: "produce",
    formerPaths: ["File/Export/SVG (page)…"],
  },
  {
    command: "paged.file.exportSvgSelection",
    path: "File/Other formats",
    label: "SVG selection…",
    order: 55.01,
    group: "produce",
    formerPaths: ["File/Export/SVG (selection)…"],
  },
  {
    command: "paged.file.assetExport",
    path: "File/Other formats",
    label: "Asset export…",
    order: 55.02,
    group: "produce",
    formerPaths: ["File/Export/Asset Export…"],
  },
  {
    command: "paged.panel.show.paged.export-center",
    path: "File",
    label: "Export center",
    order: 56,
    group: "produce",
  },
  {
    // Direct Layout 18.05: the document's own settings in one dialog.
    command: "paged.file.publicationSetup",
    path: "File",
    label: "Publication setup…",
    aliases: ["Publication setup"],
    order: 55,
    group: "document",
  },
  {
    command: "paged.file.package",
    path: "File",
    label: "Package for handoff…",
    order: 60,
    group: "produce",
    formerPaths: ["File/Package…"],
  },
  {
    command: "paged.file.print",
    path: "File",
    label: "Print…",
    order: 61,
    group: "produce",
  },
  {
    command: "paged.actions.batch",
    path: "File/Automate",
    label: "Batch…",
    order: 70,
    group: "automate",
  },
  {
    command: "paged.core.runCommand",
    path: "File/Automate",
    label: "Run document command…",
    order: 71,
    group: "automate",
    formerPaths: ["Edit/Run command…"],
  },
];
