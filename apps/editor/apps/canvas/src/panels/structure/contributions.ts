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

// The structure folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ArticlesPanel } from "./articles-panel";
import { BookmarksPanel } from "./bookmarks-panel";
import { CrossReferencesPanel } from "./cross-references-panel";
import { FIND_RESULTS_PANEL, FindResultsPanel } from "../../find/find-ui";
import { HyperlinksPanel } from "./hyperlinks-panel";
import { LayersPanel } from "./layers-panel";
import { LinksPanel } from "./links-panel";
import { OutlinePanel } from "./outline-panel";
import { StoriesPanel } from "./stories-panel";
import { TreePanel } from "./tree-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const STRUCTURE_PANELS = {
  findResults: {
    // ADR 303 — the Navigation pane's Results tab: search the document's
    // text, every hit with its context; a click goes to the hit.
    id: FIND_RESULTS_PANEL,
    get title() {
      return t(M.findResults);
    },
    component: FindResultsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  stories: {
    id: "paged.stories",
    get title() {
      return t(M.stories);
    },
    component: StoriesPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "panel-character",
  },
  links: {
    // SDK Phase 5 (named sweep) — Links list. Read-only expert
    // leaf consuming useCollection<LinkSummary>("links"). Per-row
    // relocate / update / break actions land with their
    // Operations.
    id: "paged.links",
    get title() {
      return t(M.links);
    },
    component: LinksPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  articles: {
    id: "paged.articles",
    get title() {
      return t(M.articles);
    },
    component: ArticlesPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  hyperlinks: {
    id: "paged.hyperlinks",
    get title() {
      return t(M.hyperlinks);
    },
    component: HyperlinksPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  bookmarks: {
    id: "paged.bookmarks",
    get title() {
      return t(M.bookmarks);
    },
    component: BookmarksPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  crossReferences: {
    id: "paged.cross-references",
    get title() {
      return t(M.crossReferences);
    },
    component: CrossReferencesPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  outline: {
    id: "paged.outline",
    get title() {
      return t(M.outline);
    },
    component: OutlinePanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  tree: {
    id: "paged.tree",
    get title() {
      return t(M.tree);
    },
    component: TreePanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  layers: {
    id: "paged.layers",
    get title() {
      return t(M.layers);
    },
    component: LayersPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
} satisfies Record<string, PanelContribution>;
