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

import { defineMessages } from "@paged-media/strings";

// The panels' titles, read when a title is shown, so they follow the
// editor's locale (the surface gates still read the ids statically).
export const M = defineMessages("app.builtInPanels", {
  templateForm: "Template form",
  template: "Template",
  pages: "Pages",
  exportCenter: "Export center",
  preflight: "Preflight",
  separations: "Separations",
  publicationHealth: "Health",
  stories: "Stories",
  comments: "Comments",
  componentLibrary: "Components",
  documentMap: "Document map",
  outputs: "Outputs",
  dataSource: "Data suite (preview)",
  dataGrid: "Generated pages",
  storyInspector: "Story status",
  outputReadiness: "Output readiness",
  reviewInspector: "Review",
  exportInspector: "Export settings",
  links: "Links",
  conditions: "Conditions",
  conditionSets: "Condition sets",
  colorGroups: "Color groups",
  inkManager: "Ink manager",
  styleOptions: "Style options",
  objectOptions: "Object options",
  swatchOptions: "Swatch options",
  gradientOptions: "Gradient options",
  textVariables: "Text variables",
  colorGroupOptions: "Color group options",
  numberingListOptions: "Numbering list options",
  conditionOptions: "Condition options",
  masterOptions: "Master options",
  textFields: "Text fields",
  sectionOptions: "Numbering and section options",
  guides: "Guides",
  articles: "Articles",
  hyperlinks: "Hyperlinks",
  bookmarks: "Bookmarks",
  crossReferences: "Cross-references",
  index: "Index",
  pagesList: "Page list",
  artboards: "Artboards",
  spreads: "Spreads",
  masterPages: "Master pages",
  cellStyles: "Cell styles",
  tableStyles: "Table styles",
  fonts: "Fonts",
  align: "Align",
  pathfinder: "Pathfinder",
  outline: "Outline",
  tree: "Object tree",
  inspector: "Inspector",
  character: "Character",
  paragraph: "Paragraph",
  paragraphStyles: "Paragraph styles",
  characterStyles: "Character styles",
  objectStyles: "Object styles",
  swatches: "Swatches",
  schemaListDemo: "Swatch list (schema)",
  schemaTreeDemo: "Structure (schema tree)",
  color: "Color",
  colorWheel: "Color wheel",
  gradients: "Gradients",
  stroke: "Stroke",
  objectTransform: "Object",
  textFrameOptions: "Text frame",
  textWrap: "Text wrap",
  frameFitting: "Frame fitting",
  effects: "Effects",
  transparency: "Transparency",
  appearance: "Appearance",
  layers: "Layers",
  info: "Info",
  navigator: "Navigator",
  findResults: "Find results",
  attributes: "Attributes",
  pictureAdjustments: "Picture adjustments",
  properties: "Properties",
  aiAssistant: "AI assistant",
  control: "Control",
  repl: "REPL",
  scriptEditor: "Script",
  actions: "Actions",
  keyboardShortcuts: "Keyboard shortcuts",
  models: "Models",
  generateImage: "Generate image",
  problems: "Problems",
  importReport: "Compatibility report",
  xray: "X-Ray",
  typography: "Typography debugger",
  journal: "Journal",
  data: "Data",
  history: "History",
  library: "Library",
  constraints: "Design constraints",
  contract: "Publication contract",
  variants: "Layout variants",
  table: "Table",
  tabs: "Tabs",
  glyphs: "Glyphs",
  bulletsNumbering: "Bullets and numbering",
  anchored: "Anchored object",
  assetExport: "Asset export",
  exportTagging: "Export tagging",
});
