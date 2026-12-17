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

// The built-in panels are filed by folder (each panel folder's
// contributions.ts); BUILT_IN_PANELS lists them in the one order the
// editor registers them in. Registration order is what the Window menu,
// the dock and a restored layout fall back on, so the list is pinned here:
// these ids, in this order, each folder's entries listed exactly once.

import { describe, expect, test } from "bun:test";

import { BUILT_IN_PANELS } from "../../../src/panels/built-in-panels";
import { APPEARANCE_PANELS } from "../../../src/panels/appearance/contributions";
import { AUTOMATION_PANELS } from "../../../src/panels/automation/contributions";
import { COLOR_PANELS } from "../../../src/panels/color/contributions";
import { DATA_PANELS } from "../../../src/panels/data/contributions";
import { DEV_PANELS } from "../../../src/panels/dev/contributions";
import { GEOMETRY_PANELS } from "../../../src/panels/geometry/contributions";
import { INSPECTOR_PANELS } from "../../../src/panels/inspector/contributions";
import { ML_PANELS } from "../../../src/panels/ml/contributions";
import { OPTIONS_PANELS } from "../../../src/panels/options/contributions";
import { OUTPUT_PANELS } from "../../../src/panels/output/contributions";
import { PAGES_PANELS } from "../../../src/panels/pages/contributions";
import { REVIEW_PANELS } from "../../../src/panels/review/contributions";
import { STRUCTURE_PANELS } from "../../../src/panels/structure/contributions";
import { STYLES_PANELS } from "../../../src/panels/styles/contributions";
import { TABLES_PANELS } from "../../../src/panels/tables/contributions";
import { TYPE_PANELS } from "../../../src/panels/type/contributions";
import { VIEW_PANELS } from "../../../src/panels/view/contributions";

const IN_ORDER = [
  "paged.template.form",
  "paged.template",
  "paged.pages",
  "paged.find-results",
  "paged.export-center",
  "paged.preflight",
  "paged.separations",
  "paged.publication-health",
  "paged.publication-contract",
  "paged.constraints",
  "paged.stories",
  "paged.comments",
  "paged.component-library",
  "paged.document-map",
  "paged.outputs",
  "paged.data-source",
  "paged.data-grid",
  "paged.story-inspector",
  "paged.output-readiness",
  "paged.review-inspector",
  "paged.export-inspector",
  "paged.links",
  "paged.conditions",
  "paged.condition-sets",
  "paged.color-groups",
  "paged.ink-manager",
  "paged.theme",
  "paged.color-settings",
  "paged.style-options",
  "paged.object-options",
  "paged.document-setup",
  "paged.margins-columns",
  "paged.swatch-options",
  "paged.gradient-options",
  "paged.text-variables",
  "paged.color-group-options",
  "paged.numbering-list-options",
  "paged.condition-options",
  "paged.master-options",
  "paged.text-fields",
  "paged.section-options",
  "paged.guides",
  "paged.articles",
  "paged.hyperlinks",
  "paged.bookmarks",
  "paged.cross-references",
  "paged.index",
  "paged.pages-list",
  "paged.artboards",
  "paged.spreads",
  "paged.master-pages",
  "paged.cell-styles",
  "paged.table-styles",
  "paged.fonts",
  "paged.align",
  "paged.pathfinder",
  "paged.outline",
  "paged.tree",
  "paged.inspector",
  "paged.character",
  "paged.paragraph",
  "paged.paragraph-styles",
  "paged.character-styles",
  "paged.object-styles",
  "paged.swatches",
  "paged.schema-list-demo",
  "paged.schema-tree-demo",
  "paged.color",
  "paged.color-wheel",
  "paged.gradients",
  "paged.stroke",
  "paged.object-transform",
  "paged.text-frame-options",
  "paged.text-wrap",
  "paged.frame-fitting",
  "paged.effects",
  "paged.transparency",
  "paged.appearance",
  "paged.layers",
  "paged.history",
  "paged.info",
  "paged.navigator",
  "paged.attributes",
  "paged.picture-adjustments",
  "paged.properties",
  "paged.ai-assistant",
  "paged.control",
  "paged.repl",
  "paged.script-editor",
  "paged.actions",
  "paged.keyboard-shortcuts",
  "paged.generate-image",
  "paged.models",
  "paged.problems",
  "paged.import-report",
  "paged.xray",
  "paged.typography",
  "paged.journal",
  "paged.data",
  "paged.variants",
  "paged.library",
  "paged.table",
  "paged.tabs",
  "paged.glyphs",
  "paged.bullets-numbering",
  "paged.anchored",
  "paged.object-export",
  "paged.export-tagging",
];

const FOLDERS = [
  APPEARANCE_PANELS,
  AUTOMATION_PANELS,
  COLOR_PANELS,
  DATA_PANELS,
  DEV_PANELS,
  GEOMETRY_PANELS,
  INSPECTOR_PANELS,
  ML_PANELS,
  OPTIONS_PANELS,
  OUTPUT_PANELS,
  PAGES_PANELS,
  REVIEW_PANELS,
  STRUCTURE_PANELS,
  STYLES_PANELS,
  TABLES_PANELS,
  TYPE_PANELS,
  VIEW_PANELS,
];

describe("BUILT_IN_PANELS", () => {
  test("lists the built-in panels in their registration order", () => {
    expect(BUILT_IN_PANELS.map((p) => p.id)).toEqual(IN_ORDER);
  });

  test("lists every folder's contributions exactly once", () => {
    const filed = FOLDERS.flatMap((folder) => Object.values(folder));
    expect(filed).toHaveLength(BUILT_IN_PANELS.length);
    for (const panel of filed)
      expect(BUILT_IN_PANELS.filter((p) => p === panel)).toHaveLength(1);
  });
});
