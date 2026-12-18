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

// The Insert menu's routes (editor ADR 1248; Direct Layout MN-3, the
// brief's 08.03): add content by purpose. Frames and the picture first,
// then shapes, then a submenu per purpose: story elements, links and
// references, fields and data, documents and embeds (the modules'), slide
// media (the deck's). Place image… is File's command on a second route.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const INSERT_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.insert.textFrame",
    path: "Insert",
    label: "Text frame",
    order: 1,
    group: "frames",
    icon: "tool-type",
    formerPaths: ["Object/Insert text frame"],
  },
  {
    command: "paged.insert.placeImage",
    route: "insert",
    path: "Insert",
    label: "Place image…",
    order: 2,
    group: "frames",
    icon: "tool-rectangleFrame",
  },
  {
    command: "paged.insert.tableDialog",
    path: "Insert",
    label: "Table…",
    order: 3,
    group: "frames",
    icon: "ui-grid-cols",
    formerPaths: ["Object/Insert table"],
  },
  {
    command: "paged.insert.rectangle",
    path: "Insert",
    label: "Rectangle",
    order: 10,
    group: "shapes",
    icon: "tool-rectangle",
    formerPaths: ["Object/Insert rectangle"],
  },
  {
    command: "paged.insert.ellipse",
    path: "Insert",
    label: "Ellipse",
    order: 11,
    group: "shapes",
    icon: "tool-ellipse",
    formerPaths: ["Object/Insert ellipse"],
  },
  {
    command: "paged.insert.line",
    path: "Insert",
    label: "Line",
    order: 12,
    group: "shapes",
    icon: "tool-line",
    formerPaths: ["Object/Insert line"],
  },
  {
    command: "paged.insert.star",
    path: "Insert/More shapes",
    label: "Star…",
    order: 13,
    group: "shapes",
    icon: "tool-polygon",
    formerPaths: ["Object/Insert star…"],
  },
  {
    command: "paged.core.insertAnchoredFrame",
    path: "Insert/Story elements",
    label: "Anchored frame…",
    order: 20,
    group: "content",
    formerPaths: ["Object/Insert anchored frame…"],
  },
  {
    command: "paged.insert.footnote",
    path: "Insert/Story elements",
    label: "Footnote",
    order: 21,
    group: "content",
    formerPaths: ["Type/Insert footnote"],
  },
  {
    command: "paged.insert.endnote",
    path: "Insert/Story elements",
    label: "Endnote",
    order: 22,
    group: "content",
    formerPaths: ["Type/Insert endnote"],
  },
  {
    command: "paged.core.insertHyperlink",
    path: "Insert/Links and references",
    label: "Hyperlink…",
    order: 30,
    group: "content",
    formerPaths: ["Object/Insert hyperlink…"],
  },
  {
    command: "paged.insert.bookmark",
    path: "Insert/Links and references",
    label: "Bookmark…",
    order: 31,
    group: "content",
    formerPaths: ["Type/Insert bookmark…"],
  },
  {
    command: "paged.insert.crossReference",
    path: "Insert/Links and references",
    label: "Cross-reference…",
    order: 32,
    group: "content",
    formerPaths: ["Type/Insert cross-reference…"],
  },
  {
    command: "paged.insert.indexEntry",
    path: "Insert/Links and references",
    label: "New index entry…",
    order: 33,
    group: "content",
    formerPaths: ["Type/New index entry…"],
  },
  {
    command: "paged.core.insertField",
    path: "Insert/Fields and data",
    label: "Field…",
    order: 40,
    group: "content",
    formerPaths: ["Object/Insert field…"],
  },
  {
    command: "paged.insert.barcode",
    path: "Insert/Fields and data",
    label: "Barcode…",
    order: 41,
    group: "content",
    formerPaths: ["Object/Insert barcode…"],
  },
];
