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

// The File menu's routes: where each command's row sits (editor ADR 1248,
// Direct Layout MN-1). Open, save, place and deliver.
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
    path: "File",
    label: "Open PDF…",
    order: 15,
    group: "open",
  },
  {
    command: "paged.file.close",
    path: "File",
    label: "Close",
    order: 30,
    group: "save",
  },
  {
    command: "paged.file.savePaged",
    path: "File",
    label: "Save (.paged)",
    order: 31,
    group: "save",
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
    command: "paged.file.saveAsIdml",
    path: "File",
    label: "Save As IDML…",
    order: 33,
    group: "save",
  },
  {
    command: "paged.insert.placeImage",
    path: "File",
    label: "Place…",
    order: 40,
    group: "place",
    icon: "tool-rectangleFrame",
  },
  {
    command: "paged.file.importSvg",
    path: "File/Import",
    label: "SVG…",
    order: 41,
    group: "place",
  },
  {
    command: "paged.file.exportPdf",
    path: "File",
    label: "Export PDF…",
    order: 58,
    group: "produce",
    icon: "ui-export",
  },
  {
    command: "paged.file.exportSvgPage",
    path: "File/Export",
    label: "SVG (page)…",
    order: 59,
    group: "produce",
  },
  {
    command: "paged.file.exportSvgSelection",
    path: "File/Export",
    label: "SVG (selection)…",
    order: 60,
    group: "produce",
  },
  {
    command: "paged.file.assetExport",
    path: "File/Export",
    label: "Asset Export…",
    order: 61,
    group: "produce",
  },
  {
    // Direct Layout 18.05: the document's own settings in one dialog.
    command: "paged.file.publicationSetup",
    path: "File",
    label: "Publication setup…",
    order: 55,
    group: "document",
  },
  {
    command: "paged.file.package",
    path: "File",
    label: "Package…",
    order: 60,
    group: "produce",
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
    order: 62,
    group: "produce",
  },
];
