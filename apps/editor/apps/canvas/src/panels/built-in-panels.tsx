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

// The editor's own panels: the registry entries main.tsx hands to
// <PagedShell panels>. Kept apart from main.tsx so the panel lane
// (test/panels) can enumerate and mount every entry without booting the
// app; the surface gates read the list here statically, through each
// folder's contributions.

import type { PanelContribution } from "@paged-media/shell";
import { DATA_PANELS } from "./data/contributions";
import { PAGES_PANELS } from "./pages/contributions";
import { STRUCTURE_PANELS } from "./structure/contributions";
import { OUTPUT_PANELS } from "./output/contributions";
import { REVIEW_PANELS } from "./review/contributions";
import { DEV_PANELS } from "./dev/contributions";
import { TYPE_PANELS } from "./type/contributions";
import { COLOR_PANELS } from "./color/contributions";
import { STYLES_PANELS } from "./styles/contributions";
import { OPTIONS_PANELS } from "./options/contributions";
import { GEOMETRY_PANELS } from "./geometry/contributions";
import { INSPECTOR_PANELS } from "./inspector/contributions";
import { APPEARANCE_PANELS } from "./appearance/contributions";
import { VIEW_PANELS } from "./view/contributions";
import { ML_PANELS } from "./ml/contributions";
import { AUTOMATION_PANELS } from "./automation/contributions";
import { TABLES_PANELS } from "./tables/contributions";

// The built-in panels for the canvas app. Bundle authors register
// additional panels through the registry once Step 4's loader
// lands; the cockpit's Window menu surfaces every entry. The
// CANVAS itself is not a panel — it is the cockpit's viewport slot
// (`canvasComponent`).
export const BUILT_IN_PANELS: PanelContribution[] = [
  DATA_PANELS.templateForm,
  DATA_PANELS.template,
  PAGES_PANELS.pages,
  STRUCTURE_PANELS.findResults,
  // ── Cockpit panels (styleguide E) — mode-first surfaces. ──
  OUTPUT_PANELS.exportCenter,
  OUTPUT_PANELS.preflight,
  OUTPUT_PANELS.separations,
  OUTPUT_PANELS.publicationHealth,
  OUTPUT_PANELS.contract,
  OUTPUT_PANELS.constraints,
  STRUCTURE_PANELS.stories,
  REVIEW_PANELS.comments,
  // U8 — the old `paged.data-mapping` ComingSoon stub is retired: the
  // LIVE paged.data binding work (today its data workspace,
  // media.paged.data.panel.workspace) superseded it and nothing referenced
  // the stub's id.
  DEV_PANELS.componentLibrary,
  // ── Cockpit fixed-slot panels (kit left panels + per-mode right
  //    inspectors + canvas-area mains). Registered like any panel;
  //    the mode `slots` select where they render. ──
  PAGES_PANELS.documentMap,
  OUTPUT_PANELS.outputs,
  DATA_PANELS.dataSource,
  DATA_PANELS.dataGrid,
  REVIEW_PANELS.storyInspector,
  REVIEW_PANELS.outputReadiness,
  REVIEW_PANELS.reviewInspector,
  OUTPUT_PANELS.exportInspector,
  // NOTE: the old `paged.tools` dock panel is retired — the left
  // ToolRail (shell chrome, Concept 1 AC-9) is the only tool surface.
  STRUCTURE_PANELS.links,
  TYPE_PANELS.conditions,
  TYPE_PANELS.conditionSets,
  COLOR_PANELS.colorGroups,
  COLOR_PANELS.inkManager,
  COLOR_PANELS.theme,
  COLOR_PANELS.colorSettings,
  // ADR 323 — schema-driven options over object-model addresses
  // (style definitions, the document, pages, swatches, text variables,
  // sections, guides). Every field is a PropertyField on the address.
  STYLES_PANELS.styleOptions,
  OPTIONS_PANELS.objectOptions,
  PAGES_PANELS.documentSetup,
  PAGES_PANELS.marginsColumns,
  OPTIONS_PANELS.swatchOptions,
  OPTIONS_PANELS.gradientOptions,
  OPTIONS_PANELS.textVariables,
  OPTIONS_PANELS.colorGroupOptions,
  OPTIONS_PANELS.numberingListOptions,
  OPTIONS_PANELS.conditionOptions,
  OPTIONS_PANELS.masterOptions,
  OPTIONS_PANELS.textFields,
  OPTIONS_PANELS.sectionOptions,
  OPTIONS_PANELS.guides,
  STRUCTURE_PANELS.articles,
  STRUCTURE_PANELS.hyperlinks,
  STRUCTURE_PANELS.bookmarks,
  STRUCTURE_PANELS.crossReferences,
  TYPE_PANELS.index,
  // ── SDK Phase 5 (v1 sweep) — Wave 1 structural-collection
  // panels. Each is a read-only list backed by the matching
  // documentCollection accessor.
  PAGES_PANELS.pagesList,
  PAGES_PANELS.artboards,
  PAGES_PANELS.spreads,
  PAGES_PANELS.masterPages,
  STYLES_PANELS.cellStyles,
  STYLES_PANELS.tableStyles,
  TYPE_PANELS.fonts,
  GEOMETRY_PANELS.align,
  GEOMETRY_PANELS.pathfinder,
  STRUCTURE_PANELS.outline,
  STRUCTURE_PANELS.tree,
  INSPECTOR_PANELS.inspector,
  TYPE_PANELS.character,
  TYPE_PANELS.paragraph,
  STYLES_PANELS.paragraphStyles,
  STYLES_PANELS.characterStyles,
  STYLES_PANELS.objectStyles,
  COLOR_PANELS.swatches,
  DEV_PANELS.schemaListDemo,
  DEV_PANELS.schemaTreeDemo,
  COLOR_PANELS.color,
  COLOR_PANELS.colorWheel,
  COLOR_PANELS.gradients,
  APPEARANCE_PANELS.stroke,
  GEOMETRY_PANELS.objectTransform,
  TYPE_PANELS.textFrameOptions,
  TYPE_PANELS.textWrap,
  GEOMETRY_PANELS.frameFitting,
  APPEARANCE_PANELS.effects,
  // Editor ADR 309 — Illustrator's Transparency panel (blend, opacity, the
  // opacity mask with Clip, Invert and Edit Mask) and Appearance panel
  // (stroke, fill, the object's effect stack, opacity). Host panels: no
  // edit context claims them, so they are offered in every one.
  APPEARANCE_PANELS.transparency,
  APPEARANCE_PANELS.appearance,
  STRUCTURE_PANELS.layers,
  REVIEW_PANELS.history,
  INSPECTOR_PANELS.info,
  VIEW_PANELS.navigator,
  OUTPUT_PANELS.attributes,
  APPEARANCE_PANELS.pictureAdjustments,
  INSPECTOR_PANELS.properties,
  ML_PANELS.aiAssistant,
  INSPECTOR_PANELS.control,
  DEV_PANELS.repl,
  AUTOMATION_PANELS.scriptEditor,
  AUTOMATION_PANELS.actions,
  AUTOMATION_PANELS.keyboardShortcuts,
  ML_PANELS.generateImage,
  ML_PANELS.models,
  REVIEW_PANELS.problems,
  REVIEW_PANELS.importReport,
  REVIEW_PANELS.xray,
  TYPE_PANELS.typography,
  REVIEW_PANELS.journal,
  DATA_PANELS.data,
  PAGES_PANELS.variants,
  REVIEW_PANELS.library,
  // ── Panel-gallery pass — CONCEPT panels (INDESIGN_PARITY.md).
  //    The four ●●● parity surfaces + the two in-scope output/a11y
  //    surfaces, shipped as kit-shaped honest seams with Concept
  //    badges + Target footnotes so the roadmap reads honestly.
  //    Window-menu reachable like every registered panel. ────────
  TABLES_PANELS.table,
  TYPE_PANELS.tabs,
  TYPE_PANELS.glyphs,
  TYPE_PANELS.bulletsNumbering,
  GEOMETRY_PANELS.anchored,
  OUTPUT_PANELS.assetExport,
  OUTPUT_PANELS.exportTagging,
];
