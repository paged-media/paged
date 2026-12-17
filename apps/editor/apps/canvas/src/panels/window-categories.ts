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

// Where the Window menu lists each of the editor's own panels (UX audit
// F-18). The menu had grown from the dock groups: Window ▸ Styles held
// Color, Color settings, Color wheel, Gradients, Swatches and the Ink
// manager; Window ▸ Properties held Layers, Align, Pathfinder, Info, the
// Inspector and the AI assistant; fifteen panels sat at the top above
// eight sub-menus. It now follows the categories of the Direct Layout
// brief's chapter 33 (Color, Styles, Type and tables, Pages and layout,
// Objects and images, Interactive, Data and automation, Output and review,
// Diagnostics; Utilities is gone, its panels in those), with one entry per
// panel and only the panels a designer reaches for all day one click deep.
// A panel used at its point of use (POINT_OF_USE below: the control bar's
// settings, the inspectors, the keyboard shortcuts) has no Window row; it
// opens where it is used and from Window ▸ Find panel…. A panel this table
// does not name falls back to its `defaultGroup` (PagedShell's
// `windowMenuGroup`).

import type { PanelContribution, WindowCategory } from "@paged-media/shell";

export const WINDOW_CATEGORY: Readonly<Record<string, WindowCategory>> = {
  // ── one click deep ──
  "paged.properties": "Workspace",
  "paged.pages": "Workspace",
  "paged.layers": "Workspace",
  "paged.links": "Workspace",
  "paged.document-map": "Workspace",
  "paged.stories": "Workspace",
  "paged.library": "Workspace",
  "paged.comments": "Workspace",
  // ── Color ──
  "paged.color": "Color",
  "paged.color-wheel": "Color",
  "paged.swatches": "Color",
  "paged.gradients": "Color",
  "paged.color-groups": "Color",
  "paged.swatch-options": "Color",
  "paged.gradient-options": "Color",
  "paged.color-group-options": "Color",
  "paged.ink-manager": "Color",
  "paged.color-settings": "Color",
  "paged.theme": "Color",
  // ── Styles ──
  "paged.paragraph-styles": "Styles",
  "paged.character-styles": "Styles",
  "paged.object-styles": "Styles",
  "paged.cell-styles": "Styles",
  "paged.table-styles": "Styles",
  "paged.style-options": "Styles",
  "paged.component-library": "Styles",
  // ── Type and tables ──
  "paged.character": "Type and tables",
  "paged.paragraph": "Type and tables",
  "paged.glyphs": "Type and tables",
  "paged.tabs": "Type and tables",
  "paged.bullets-numbering": "Type and tables",
  "paged.numbering-list-options": "Type and tables",
  "paged.table": "Type and tables",
  "paged.text-frame-options": "Type and tables",
  "paged.fonts": "Type and tables",
  "paged.text-variables": "Type and tables",
  "paged.text-fields": "Type and tables",
  "paged.conditions": "Type and tables",
  "paged.condition-sets": "Type and tables",
  "paged.condition-options": "Type and tables",
  "paged.index": "Type and tables",
  "paged.find-results": "Type and tables",
  "paged.story-inspector": "Type and tables",
  // ── Objects and images, then Pages and layout ──
  "paged.align": "Objects and images",
  "paged.pathfinder": "Objects and images",
  "paged.object-transform": "Objects and images",
  "paged.stroke": "Objects and images",
  "paged.effects": "Objects and images",
  "paged.transparency": "Objects and images",
  "paged.appearance": "Objects and images",
  "paged.text-wrap": "Objects and images",
  "paged.frame-fitting": "Objects and images",
  "paged.anchored": "Objects and images",
  "paged.object-options": "Objects and images",
  "paged.picture-adjustments": "Objects and images",
  "paged.generate-image": "Objects and images",
  "paged.document-setup": "Pages and layout",
  "paged.margins-columns": "Pages and layout",
  "paged.guides": "Pages and layout",
  "paged.pages-list": "Pages and layout",
  "paged.spreads": "Pages and layout",
  "paged.artboards": "Pages and layout",
  "paged.master-pages": "Pages and layout",
  "paged.master-options": "Pages and layout",
  "paged.section-options": "Pages and layout",
  "paged.navigator": "Pages and layout",
  "paged.variants": "Pages and layout",
  // ── Interactive ──
  "paged.hyperlinks": "Interactive",
  "paged.bookmarks": "Interactive",
  "paged.cross-references": "Interactive",
  "paged.articles": "Interactive",
  // ── Output and review ──
  "paged.outputs": "Output and review",
  "paged.export-center": "Output and review",
  "paged.export-inspector": "Output and review",
  "paged.preflight": "Output and review",
  "paged.output-readiness": "Output and review",
  "paged.publication-health": "Output and review",
  "paged.constraints": "Output and review",
  "paged.publication-contract": "Output and review",
  "paged.separations": "Output and review",
  "paged.object-export": "Output and review",
  "paged.export-tagging": "Output and review",
  "paged.import-report": "Output and review",
  "paged.review-inspector": "Output and review",
  // ── Data and automation ──
  "paged.data": "Data and automation",
  "paged.actions": "Data and automation",
  "paged.script-editor": "Data and automation",
  "paged.template": "Data and automation",
  "paged.template.form": "Data and automation",
  // ── Diagnostics ──
  "paged.history": "Diagnostics",
  "paged.journal": "Diagnostics",
  "paged.problems": "Diagnostics",
};

/** The former Window ▸ Utilities panels the brief opens where they are
 *  used: Edit ▸ Settings (Control as Customize quick controls, Models,
 *  Shortcuts), Help (Keyboard shortcuts), View (Go to object tree, the
 *  diagnostics X-Ray and Typography debugger), a section of Properties
 *  (Attributes, Info, Inspector), Document map (Outline), and search
 *  (AI assistant). Each keeps its title for search and the panel finder. */
export const POINT_OF_USE: ReadonlySet<string> = new Set([
  "paged.ai-assistant",
  "paged.attributes",
  "paged.control",
  "paged.info",
  "paged.inspector",
  "paged.keyboard-shortcuts",
  "paged.models",
  "paged.outline",
  "paged.tree",
  "paged.typography",
  "paged.xray",
]);

/** The panels with their Window-menu category set from the table (one
 *  the panel sets itself wins), and the point-of-use panels marked. */
export function withWindowCategories(
  panels: readonly PanelContribution[],
): PanelContribution[] {
  return panels.map((p) => {
    if (POINT_OF_USE.has(p.id)) return { ...p, pointOfUse: true };
    return p.windowCategory || !WINDOW_CATEGORY[p.id]
      ? p
      : { ...p, windowCategory: WINDOW_CATEGORY[p.id] };
  });
}
