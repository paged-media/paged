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

// The pages folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { DocumentMapPanel } from "./document-map-panel";
import {
  DocumentSetupPanel,
  MarginsColumnsPanel,
} from "./document-setup-panel";
import {
  MastersPanel,
  PagesArtboardsPanel,
  PagesPanel,
  PagesVariantsPanel,
} from "./module/panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

// Direct Layout PN-2 (ADR 1248): the Pages module is the one page
// navigation surface. The Page list, Spreads and Outline panels it
// replaced are retired; their ids are aliases (`deprecated-ids.json`).
export const PAGES_PANELS = {
  pages: {
    id: "paged.pages",
    get title() {
      return t(M.pages);
    },
    component: PagesPanel,
    // The panels it replaced, by their names (English and the editor's).
    get aliases() {
      return [
        ...new Set([
          "Page list",
          "Spreads",
          "Thumbnails",
          t(M.pagesList),
          t(M.spreads),
        ]),
      ];
    },
    defaultDock: "left",
    defaultGroup: "structure",
  },
  documentMap: {
    id: "paged.document-map",
    get title() {
      return t(M.documentMap);
    },
    component: DocumentMapPanel,
    // The Outline panel it replaced: its Structure lens holds the headings.
    get aliases() {
      return [...new Set(["Outline", t(M.outline)])];
    },
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "panel-pages",
  },
  documentSetup: {
    id: "paged.document-setup",
    get title() {
      return t(M.documentSetup);
    },
    component: DocumentSetupPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  marginsColumns: {
    id: "paged.margins-columns",
    get title() {
      return t(M.marginsColumns);
    },
    component: MarginsColumnsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  // Engine ADR 1011 — pages as artboards placed on the canvas: list,
  // rename, reorder, options, rearrange, export per artboard.
  artboards: {
    id: "paged.artboards",
    get title() {
      return t(M.artboards);
    },
    component: PagesArtboardsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
    icon: "tool-artboard",
  },
  masterPages: {
    id: "paged.master-pages",
    get title() {
      return t(M.masterPages);
    },
    component: MastersPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  variants: {
    // Editor ADR 1235 — the layout's variants, on the library's refs.
    id: "paged.variants",
    get title() {
      return t(M.variants);
    },
    component: PagesVariantsPanel,
    defaultDock: "right",
  },
} satisfies Record<string, PanelContribution>;
