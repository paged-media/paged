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
// app; the surface gates read the literal here.

import { TemplateFormPanel } from "./data/template/form-panel";
import { TemplatePanel } from "./data/template/template-panel";
import { AIAssistant, type PanelContribution } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { CharacterPanel } from "./type/character-panel";
import { ArticlesPanel } from "./structure/articles-panel";
import { BookmarksPanel } from "./structure/bookmarks-panel";
import { CharacterStylesPanel } from "./styles/character-styles-panel";
import { ColorGroupsPanel } from "./color/color-groups-panel";
import { ColorSettingsPanel } from "./color/color-settings-panel";
import {
  StyleOptionsPanel,
  STYLE_OPTIONS_PANEL,
} from "./styles/style-options-panel";
import {
  DocumentSetupPanel,
  MarginsColumnsPanel,
} from "./pages/document-setup-panel";
import { ObjectOptionsPanel } from "./options/object-options-panel";
import {
  GradientOptionsPanel,
  ColorGroupOptionsPanel,
  NumberingListOptionsPanel,
  ConditionOptionsPanel,
  MasterOptionsPanel,
  FieldOptionsPanel,
  GuidesPanel,
  SectionOptionsPanel,
  SwatchOptionsPanel,
  TextVariablesPanel,
} from "./options/object-options-panels";
import { InkManagerPanel } from "./color/ink-manager-panel";
import { ThemePanel } from "./color/theme-panel";
import { ConditionSetsPanel } from "./type/condition-sets-panel";
import { ConditionsPanel } from "./type/conditions-panel";
import { CrossReferencesPanel } from "./structure/cross-references-panel";
import { HyperlinksPanel } from "./structure/hyperlinks-panel";
import { IndexPanel } from "./type/index-panel";
import { InfoPanel } from "./inspector/info-panel";
import { ZoomNavigatorPanel } from "./view/zoom-navigator-panel";
import { LinksPanel } from "./structure/links-panel";
import { AppearancePanel } from "./appearance/appearance-panel";
import { EffectsPanel } from "./appearance/effects-panel";
import { TransparencyPanel } from "./appearance/transparency-panel";
import { FrameFittingPanel } from "./geometry/frame-fitting-panel";
import { GradientsPanel } from "./color/gradients-panel";
import { ObjectStylesPanel } from "./styles/object-styles-panel";
import { ObjectTransformPanel } from "./geometry/object-transform-panel";
import { AlignPanel } from "./geometry/align-panel";
import { AttributesPanel } from "./output/attributes-panel";
import { PictureAdjustmentsPanel } from "./appearance/picture-adjustments-panel";
import { ControlPanel } from "./inspector/control-panel";
import { PropertiesPanel } from "./inspector/properties-panel";
import { PathfinderPanel } from "./geometry/pathfinder-panel";
import { CellStylesPanel } from "./styles/cell-styles-panel";
import { ColorPanel } from "./color/color-panel";
import { ColorWheelPanel } from "./color/color-wheel-panel";
import { FontsPanel } from "./type/fonts-panel";
import { TablePanel } from "./tables/table-panel";
import { TabsPanel } from "./type/tabs-panel";
import { GlyphsPanel } from "./type/glyphs-panel";
import { BulletsPanel } from "./type/bullets-panel";
import { ExportTaggingPanel } from "./output/export-tagging-panel";
import { MasterPagesPanel } from "./pages/master-pages-panel";
import { ArtboardsPanel } from "./pages/artboards-panel";
import { PagesListPanel } from "./pages/pages-list-panel";
import { SpreadsPanel } from "./pages/spreads-panel";
import { TableStylesPanel } from "./styles/table-styles-panel";
import { SwatchesPanel } from "./color/swatches-panel";
import { SchemaListDemoPanel } from "./dev/schema-list-demo-panel";
import { SchemaTreeDemoPanel } from "./dev/schema-tree-demo-panel";
import { TextFrameOptionsPanel } from "./type/text-frame-options-panel";
import { TextWrapPanel } from "./type/text-wrap-panel";
import { ParagraphPanel } from "./type/paragraph-panel";
import { ParagraphStylesPanel } from "./styles/paragraph-styles-panel";
import { StrokePanel } from "./appearance/stroke-panel";
import { InspectorPanel } from "./inspector/inspector-panel";
import { LayersPanel } from "./structure/layers-panel";
import { NavigatorPanel } from "./pages/navigator-panel";
import { FIND_RESULTS_PANEL, FindResultsPanel } from "../find/find-ui";
import { OutlinePanel } from "./structure/outline-panel";
import { ActionsPanel } from "./automation/actions-panel";
import { ReplPanel } from "./dev/repl-panel";
// Loaded when first shown, each a chunk of its own (./lazy-panels.tsx).
import {
  AnchoredPanel,
  AssetExportPanel,
  ContractPanel,
  GenerateImagePanel,
  ImportReportPanel,
  JournalPanel,
  LibraryPanel,
  ModelsPanel,
  ScriptEditorPanel,
  TypographyPanel,
  VariantsPanel,
  XRayPanel,
} from "./lazy-panels";
import { KeyboardShortcutsPanel } from "./automation/keyboard-shortcuts-panel";
import { ProblemsPanel } from "./review/problems-panel";
import { DataPanel } from "./data/data-panel";
import { HistoryPanel } from "./review/history-panel";
import { ConstraintsPanel } from "./output/constraints-panel";
import { TreePanel } from "./structure/tree-panel";
import { ExportCenterPanel } from "./output/export-center-panel";
import { PreflightPanel } from "./output/preflight-panel";
import { PublicationHealthPanel } from "./output/publication-health-panel";
import { SeparationsPanel } from "./output/separations-panel";
import { ComponentLibraryPanel } from "./dev/stub-panels";
import { CommentsPanel } from "./review/comments-panel";
import { StoriesPanel } from "./structure/stories-panel";
import { DocumentMapPanel } from "./pages/document-map-panel";
import { ExportInspectorPanel, OutputsPanel } from "./output/export-views";
import { DataGridPanel, DataSourcePanel } from "./data/data-views";
import {
  OutputReadinessPanel,
  ReviewInspectorPanel,
  StoryInspectorPanel,
} from "./review/mode-inspectors";

// The panels' titles, read when a title is shown, so they follow the
// editor's locale (the surface gates still read the ids statically).
const M = defineMessages("app.builtInPanels", {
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
  theme: "Theme",
  colorSettings: "Color settings",
  styleOptions: "Style options",
  objectOptions: "Object options",
  documentSetup: "Document setup",
  marginsColumns: "Margins and columns",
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

// The built-in panels for the canvas app. Bundle authors register
// additional panels through the registry once Step 4's loader
// lands; the cockpit's Window menu surfaces every entry. The
// CANVAS itself is not a panel — it is the cockpit's viewport slot
// (`canvasComponent`).
export const BUILT_IN_PANELS: PanelContribution[] = [
  // The template form (docs/composable-editor.md §7.10): the fields a
  // filler fills in. The fill presets put it in the inspector slot.
  {
    id: "paged.template.form",
    get title() {
      return t(M.templateForm);
    },
    component: TemplateFormPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-properties",
  },
  // The Template panel (plan F1, F2): an author makes fields, sets what a
  // filler may do, and previews the template as a filler.
  {
    id: "paged.template",
    get title() {
      return t(M.template);
    },
    component: TemplatePanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-properties",
  },
  {
    id: "paged.pages",
    get title() {
      return t(M.pages);
    },
    component: NavigatorPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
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
  // ── Cockpit panels (styleguide E) — mode-first surfaces. ──
  {
    id: "paged.export-center",
    get title() {
      return t(M.exportCenter);
    },
    component: ExportCenterPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  {
    id: "paged.preflight",
    get title() {
      return t(M.preflight);
    },
    component: PreflightPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  {
    id: "paged.separations",
    get title() {
      return t(M.separations);
    },
    component: SeparationsPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-swatch-fill",
  },
  {
    id: "paged.publication-health",
    get title() {
      return t(M.publicationHealth);
    },
    component: PublicationHealthPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-warn",
  },
  {
    // Editor ADR 1236 — the publication contract and its readiness.
    id: "paged.publication-contract",
    get title() {
      return t(M.contract);
    },
    component: ContractPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  {
    // Editor ADR 1233 — the document's design constraints.
    id: "paged.constraints",
    get title() {
      return t(M.constraints);
    },
    component: ConstraintsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  {
    id: "paged.stories",
    get title() {
      return t(M.stories);
    },
    component: StoriesPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "panel-character",
  },
  {
    id: "paged.comments",
    get title() {
      return t(M.comments);
    },
    component: CommentsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-comment",
  },
  // U8 — the old `paged.data-mapping` ComingSoon stub is retired: the
  // LIVE paged.data binding work (today its data workspace,
  // media.paged.data.panel.workspace) superseded it and nothing referenced
  // the stub's id.
  {
    id: "paged.component-library",
    get title() {
      return t(M.componentLibrary);
    },
    component: ComponentLibraryPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-component",
    // A "coming soon" card: no component library behind it (ADR 207,
    // amendment of 2026-12-17). Development builds only.
    unbacked: true,
  },
  // ── Cockpit fixed-slot panels (kit left panels + per-mode right
  //    inspectors + canvas-area mains). Registered like any panel;
  //    the mode `slots` select where they render. ──
  {
    id: "paged.document-map",
    get title() {
      return t(M.documentMap);
    },
    component: DocumentMapPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "panel-pages",
  },
  {
    id: "paged.outputs",
    get title() {
      return t(M.outputs);
    },
    component: OutputsPanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  {
    // U8 — the LIVE paged.data plugin panels own the data surface;
    // this built-in stays only as the honest data-suite seam, titled
    // so it can't be mistaken for the live plugin panel.
    id: "paged.data-source",
    get title() {
      return t(M.dataSource);
    },
    component: DataSourcePanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-database",
    // No longer OFFERED in Window: "not connected" / "coming soon" beside
    // the live Data sources panel read as a second, broken data surface.
    // Still registered and openable (specs, the palette).
    devOnly: true,
  },
  {
    id: "paged.data-grid",
    get title() {
      return t(M.dataGrid);
    },
    component: DataGridPanel,
    defaultDock: "center",
    defaultGroup: "cockpit",
    icon: "ui-bolt",
    // Same: a ComingSoon card that overlapped paged.data's live panels.
    devOnly: true,
  },
  {
    id: "paged.story-inspector",
    get title() {
      return t(M.storyInspector);
    },
    component: StoryInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-paragraph",
    // A story count beside a "coming soon" card: per-story status waits on
    // the stories collection and a collaboration backend. Development
    // builds only (ADR 207, amendment of 2026-12-17).
    unbacked: true,
  },
  {
    id: "paged.output-readiness",
    get title() {
      return t(M.outputReadiness);
    },
    component: OutputReadinessPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-target",
  },
  {
    id: "paged.review-inspector",
    get title() {
      return t(M.reviewInspector);
    },
    component: ReviewInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-pin",
  },
  {
    id: "paged.export-inspector",
    get title() {
      return t(M.exportInspector);
    },
    component: ExportInspectorPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "ui-export",
  },
  // NOTE: the old `paged.tools` dock panel is retired — the left
  // ToolRail (shell chrome, Concept 1 AC-9) is the only tool surface.
  {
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
  {
    // SDK Phase 5 (v1 sweep) — Conditions list. Read-only expert
    // leaf consuming useCollection<ConditionSummary>("conditions").
    // Per-condition visibility toggle lands with
    // `Operation::SetConditionVisible`.
    id: "paged.conditions",
    get title() {
      return t(M.conditions);
    },
    component: ConditionsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.condition-sets",
    get title() {
      return t(M.conditionSets);
    },
    component: ConditionSetsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.color-groups",
    get title() {
      return t(M.colorGroups);
    },
    component: ColorGroupsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.ink-manager",
    get title() {
      return t(M.inkManager);
    },
    component: InkManagerPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.theme",
    get title() {
      return t(M.theme);
    },
    component: ThemePanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.color-settings",
    get title() {
      return t(M.colorSettings);
    },
    component: ColorSettingsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  // ADR 323 — schema-driven options over object-model addresses
  // (style definitions, the document, pages, swatches, text variables,
  // sections, guides). Every field is a PropertyField on the address.
  {
    id: STYLE_OPTIONS_PANEL,
    get title() {
      return t(M.styleOptions);
    },
    component: StyleOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.object-options",
    get title() {
      return t(M.objectOptions);
    },
    component: ObjectOptionsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    id: "paged.document-setup",
    get title() {
      return t(M.documentSetup);
    },
    component: DocumentSetupPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.margins-columns",
    get title() {
      return t(M.marginsColumns);
    },
    component: MarginsColumnsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.swatch-options",
    get title() {
      return t(M.swatchOptions);
    },
    component: SwatchOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.gradient-options",
    get title() {
      return t(M.gradientOptions);
    },
    component: GradientOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.text-variables",
    get title() {
      return t(M.textVariables);
    },
    component: TextVariablesPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.color-group-options",
    get title() {
      return t(M.colorGroupOptions);
    },
    component: ColorGroupOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.numbering-list-options",
    get title() {
      return t(M.numberingListOptions);
    },
    component: NumberingListOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.condition-options",
    get title() {
      return t(M.conditionOptions);
    },
    component: ConditionOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.master-options",
    get title() {
      return t(M.masterOptions);
    },
    component: MasterOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.text-fields",
    get title() {
      return t(M.textFields);
    },
    component: FieldOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.section-options",
    get title() {
      return t(M.sectionOptions);
    },
    component: SectionOptionsPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.guides",
    get title() {
      return t(M.guides);
    },
    component: GuidesPanel,
    defaultDock: "right",
    defaultGroup: "structure",
  },
  {
    id: "paged.articles",
    get title() {
      return t(M.articles);
    },
    component: ArticlesPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.hyperlinks",
    get title() {
      return t(M.hyperlinks);
    },
    component: HyperlinksPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.bookmarks",
    get title() {
      return t(M.bookmarks);
    },
    component: BookmarksPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.cross-references",
    get title() {
      return t(M.crossReferences);
    },
    component: CrossReferencesPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.index",
    get title() {
      return t(M.index);
    },
    component: IndexPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  // ── SDK Phase 5 (v1 sweep) — Wave 1 structural-collection
  // panels. Each is a read-only list backed by the matching
  // documentCollection accessor.
  {
    id: "paged.pages-list",
    get title() {
      return t(M.pagesList);
    },
    component: PagesListPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  // Engine ADR 1011 — pages as artboards placed on the canvas: list,
  // rename, reorder, options, rearrange, export per artboard.
  {
    id: "paged.artboards",
    get title() {
      return t(M.artboards);
    },
    component: ArtboardsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
    icon: "tool-artboard",
  },
  {
    id: "paged.spreads",
    get title() {
      return t(M.spreads);
    },
    component: SpreadsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.master-pages",
    get title() {
      return t(M.masterPages);
    },
    component: MasterPagesPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.cell-styles",
    get title() {
      return t(M.cellStyles);
    },
    component: CellStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.table-styles",
    get title() {
      return t(M.tableStyles);
    },
    component: TableStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    id: "paged.fonts",
    get title() {
      return t(M.fonts);
    },
    component: FontsPanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    // SDK Phase 5 (v1 sweep) — Align palette. Reads element
    // selection + each frame's bounds, dispatches N SetProperty
    // mutations to align. v1 limitation: each frame is its own
    // undo entry (wire-level Batch lands as a follow-up).
    id: "paged.align",
    get title() {
      return t(M.align);
    },
    component: AlignPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (v1 sweep) — Pathfinder. v1 ships Union via
    // BBox math; Subtract / Intersect / Exclude buttons exist
    // but are disabled (need Bezier CSG, v2).
    id: "paged.pathfinder",
    get title() {
      return t(M.pathfinder);
    },
    component: PathfinderPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    id: "paged.outline",
    get title() {
      return t(M.outline);
    },
    component: OutlinePanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.tree",
    get title() {
      return t(M.tree);
    },
    component: TreePanel,
    defaultDock: "left",
    defaultGroup: "structure",
  },
  {
    id: "paged.inspector",
    get title() {
      return t(M.inspector);
    },
    component: InspectorPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // SDK Phase 3 — Character panel rendered as a declarative
    // composition over `@paged-media/catalog`. Bindings target content-
    // scope (the current text selection mapped to an
    // ElementId.storyRange); the apply arm at
    // (NodeId::StoryRange, Character*) commits each edit.
    id: "paged.character",
    get title() {
      return t(M.character);
    },
    component: CharacterPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 3 — Paragraph panel. Content-scope bindings;
    // apply layer rounds the range to whole paragraphs.
    id: "paged.paragraph",
    get title() {
      return t(M.paragraph);
    },
    component: ParagraphPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 — Paragraph Styles list (expert leaf, hybrid
    // candidate). Reads documentCollection:paragraphStyles;
    // applies via appliedParagraphStyle write. Per the
    // panel-catalog doc §5.3 + §5.5.
    id: "paged.paragraph-styles",
    get title() {
      return t(M.paragraphStyles);
    },
    component: ParagraphStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // SDK Phase 5 — Character Styles. Direct twin of
    // Paragraph Styles using the same PAGED_INPUT_COLLECTION_SELECT
    // primitive with collectionName: "characterStyles" + a
    // content-scope binding to appliedCharacterStyle. Validates
    // the §9 ≥2-panels rule for the new primitive.
    id: "paged.character-styles",
    get title() {
      return t(M.characterStyles);
    },
    component: CharacterStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // SDK Phase 5 (v1 sweep) — Object Styles. Element-scope
    // binding to appliedObjectStyle (uses the apply arm shipped
    // with Track A's Task G). collectionName: "objectStyles"
    // routes through the new model accessor.
    id: "paged.object-styles",
    get title() {
      return t(M.objectStyles);
    },
    component: ObjectStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // SDK Phase 5 (named sweep) — Swatches. Validates the
    // `valueType: "colorRef"` extension to
    // PAGED_INPUT_COLLECTION_SELECT — same primitive that drives
    // Paragraph / Character / Object Styles, now writing a
    // Value::ColorRef payload. Element-scope binding to
    // frameFillColor.
    id: "paged.swatches",
    get title() {
      return t(M.swatches);
    },
    component: SwatchesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // B-01/G3 (schema v1.1) — the list-widget + applyEntity CONSUMER
    // PROOF: a schema-driven panel over the REAL swatches collection
    // (row selection published back as a binding; Fill = applyEntity
    // write, Stroke = command dispatch with the row id as payload).
    // Rendered through the SAME SchemaPanelRenderer the bundle host
    // injects. Driven by tests/e2e/schema-list-panel.spec.ts.
    id: "paged.schema-list-demo",
    devOnly: true,
    get title() {
      return t(M.schemaListDemo);
    },
    component: SchemaListDemoPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // Schema v1.2 — the TREE ROWS / DRAG-REORDER / INLINE RENAME
    // consumer proof (ADR 023 phase B). Two declared lists: the real
    // scene outline as a tree whose drag emits the engine's
    // `reorderElement`, and the live `layers` collection whose rename
    // and reorder go through commands (`layerSetName` / `layerMove`
    // are dedicated ops, not property writes). NOT the Layers panel —
    // phase C owns that. Driven by tests/e2e/schema-tree-panel.spec.ts.
    id: "paged.schema-tree-demo",
    devOnly: true,
    get title() {
      return t(M.schemaTreeDemo);
    },
    component: SchemaTreeDemoPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // SDK Phase 5 (v1 sweep) — Color editor. Fill swatch picker
    // + fill tint scrub. Complements Swatches (the palette
    // browser) per `docs/archive/editor/panel-catalog.md` §6
    // Tier 2b. CMYK/RGB sliders are v2.
    id: "paged.color",
    get title() {
      return t(M.color);
    },
    component: ColorPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // Panel-gallery pass — the colour wheel (brand kit
    // color-wheel.jsx, fully live). HSV wheel + value track,
    // HEX/RGB/CMYK/HSL synced fields, colour-theory harmonies;
    // "Add to Swatches" lands the palette as real swatches via
    // one batched createSwatch (single undo). Also reachable
    // from the Color panel.
    id: "paged.color-wheel",
    get title() {
      return t(M.colorWheel);
    },
    component: ColorWheelPanel,
    defaultDock: "right",
    defaultGroup: "styles",
    icon: "panel-color",
  },
  {
    // SDK Phase 5 (v1 sweep) — Gradients. Direct twin of Swatches
    // but reading documentCollection:gradients. Both gradients
    // and swatches commit through the same FrameFillColor apply
    // arm (Value::ColorRef payload carrying either a Swatch or
    // Gradient self_id).
    id: "paged.gradients",
    get title() {
      return t(M.gradients);
    },
    component: GradientsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  {
    // SDK Phase 3 — Stroke panel as a declarative composition.
    // Element-scope bindings over existing FrameStrokeWeight +
    // FrameStrokeColor apply arms.
    id: "paged.stroke",
    get title() {
      return t(M.stroke);
    },
    component: StrokePanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 3 — Object/Transform panel. Element-scope bindings
    // over FrameBounds + FrameOpacity.
    id: "paged.object-transform",
    get title() {
      return t(M.objectTransform);
    },
    component: ObjectTransformPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (v1 sweep) — Text Frame Options. Element-scope
    // binding to frameInsetSpacing (the [top, left, bottom, right]
    // in pt). Vertical-justify + columns + auto-sizing rows join
    // as their apply arms ship.
    id: "paged.text-frame-options",
    get title() {
      return t(M.textFrameOptions);
    },
    component: TextFrameOptionsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (v1 sweep) — Text Wrap. Element-scope bindings
    // to frameTextWrapMode (toggle-group) + frameTextWrapOffsets
    // (bounds). Both share the same Option<TextWrap> backing
    // field — the apply layer preserves the unset half.
    id: "paged.text-wrap",
    get title() {
      return t(M.textWrap);
    },
    component: TextWrapPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (v1 sweep) — Frame Fitting. Rectangle-only.
    // Two rows on the shared Option<FrameFittingOption> field
    // (type toggle-group + crops bounds). Apply arms preserve
    // the unset half.
    id: "paged.frame-fitting",
    get title() {
      return t(M.frameFitting);
    },
    component: FrameFittingPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (named sweep) — Effects (v1 stub). Drop-shadow
    // enabled toggle only; the apply layer materialises a default
    // DropShadowSetting on true. Per-field editors (color,
    // offset, blur) land when their PropertyPaths ship.
    id: "paged.effects",
    get title() {
      return t(M.effects);
    },
    component: EffectsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  // Editor ADR 309 — Illustrator's Transparency panel (blend, opacity, the
  // opacity mask with Clip, Invert and Edit Mask) and Appearance panel
  // (stroke, fill, the object's effect stack, opacity). Host panels: no
  // edit context claims them, so they are offered in every one.
  {
    id: "paged.transparency",
    get title() {
      return t(M.transparency);
    },
    component: TransparencyPanel,
    defaultDock: "right",
    defaultGroup: "properties",
    icon: "panel-transparency",
  },
  {
    id: "paged.appearance",
    get title() {
      return t(M.appearance);
    },
    component: AppearancePanel,
    defaultDock: "right",
    defaultGroup: "properties",
    icon: "panel-appearance",
  },
  {
    id: "paged.layers",
    get title() {
      return t(M.layers);
    },
    component: LayersPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  // Editor ADR 285 — every undo step by name (engine ADR 1030), click to
  // go back to one; snapshots; the active edit context's own steps.
  {
    id: "paged.history",
    get title() {
      return t(M.history);
    },
    component: HistoryPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
    icon: "ui-history",
  },
  {
    // SDK Phase 5 (v1 sweep) — read-only document info. Expert
    // leaf wrapping `useDocumentMeta()`. Per the
    // `docs/archive/editor/panel-catalog.md` §6 Tier 5 + §5.6.
    id: "paged.info",
    get title() {
      return t(M.info);
    },
    component: InfoPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // WP4.5 — the zoom proxy (a view of the page with the view rectangle;
    // drag to pan, zoom slider / field / buttons). `paged.pages` is the
    // page list, which this repository called "navigator" before.
    id: "paged.navigator",
    get title() {
      return t(M.navigator);
    },
    component: ZoomNavigatorPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // SDK Phase 5 (v1 sweep) — Attributes editor. v1 surface
    // is the Nonprinting toggle. Per `panel-catalog-and-sdk-
    // extension.md` §6 Tier 5.
    id: "paged.attributes",
    get title() {
      return t(M.attributes);
    },
    component: AttributesPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // Engine ADR 1037 — quick picture fixes on a placed image (the image
    // frame's filter stack), in every module's context.
    id: "paged.picture-adjustments",
    get title() {
      return t(M.pictureAdjustments);
    },
    component: PictureAdjustmentsPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // SDK Phase 5 (v1 sweep) — Properties context router. Per
    // `docs/archive/editor/panel-catalog.md` §6 Tier 6 — the
    // "Properties" idiom. Composes Object Transform + Stroke
    // (element scope) and Character + Paragraph (content scope)
    // conditionally on selection state.
    id: "paged.properties",
    get title() {
      return t(M.properties);
    },
    component: PropertiesPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // ADR 221 — the one place Claude works: Ask (diagnosis, suggestions,
    // requests), New document from a brief, and each run's progress.
    id: "paged.ai-assistant",
    get title() {
      return t(M.aiAssistant);
    },
    component: AIAssistant,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  {
    // SDK Phase 5 (v1 sweep) — Control bar. Horizontal-strip
    // variant of Properties (same compositions, scrollable row
    // layout). Per `docs/archive/editor/panel-catalog.md` §6
    // Tier 6.
    id: "paged.control",
    get title() {
      return t(M.control);
    },
    component: ControlPanel,
    defaultDock: "bottom",
    defaultGroup: "chrome",
  },
  {
    id: "paged.repl",
    devOnly: true,
    get title() {
      return t(M.repl);
    },
    component: ReplPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // A designer surface since the Ask bar (ADR 221): Claude writes the
    // script, so it no longer takes a developer to use it.
    id: "paged.script-editor",
    get title() {
      return t(M.scriptEditor);
    },
    component: ScriptEditorPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // Actions — record/replay a command sequence. Sits beside the REPL
    // and the script editor because it is the third member of the
    // automation family (Illustrator's "scripting / actions / plugins"
    // row); the recorder itself lives in the shell, above the dock.
    id: "paged.actions",
    get title() {
      return t(M.actions);
    },
    component: ActionsPanel,
    defaultDock: "right",
    defaultGroup: "console",
    icon: "panel-actions",
  },
  {
    id: "paged.keyboard-shortcuts",
    get title() {
      return t(M.keyboardShortcuts);
    },
    component: KeyboardShortcutsPanel,
    defaultDock: "right",
    defaultGroup: "workspace",
  },
  {
    // Editor ADR 313 — Generate Image: a prompt into any image frame.
    id: "paged.generate-image",
    get title() {
      return t(M.generateImage);
    },
    component: GenerateImagePanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // Editor ADR 290 — Settings ▸ Models: the ML service's models (install
    // with consent, licence acknowledgement, quantisation, disk use, GPU
    // detection, the local image model's host and files).
    id: "paged.models",
    get title() {
      return t(M.models);
    },
    component: ModelsPanel,
    defaultDock: "right",
    defaultGroup: "workspace",
  },
  {
    // paged.web W-05 — the host problems panel: consumes
    // `host.diagnostics` from EVERY loaded bundle via the injected
    // sink (problems-store), not just inline in a plugin's own panel.
    id: "paged.problems",
    get title() {
      return t(M.problems);
    },
    component: ProblemsPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // Editor ADR 1222 — the compatibility report: what every import and
    // export could not carry (engine ADR 1097's loss entries), explained,
    // with where it stood.
    id: "paged.import-report",
    get title() {
      return t(M.importReport);
    },
    component: ImportReportPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // Editor ADR 1237 — Document X-Ray, the "Why?" inspector: the engine's
    // facts on why the selection looks and behaves as it does.
    id: "paged.xray",
    get title() {
      return t(M.xray);
    },
    component: XRayPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // Editor ADR 1238 — the Typography Debugger: the story's lines, how
    // tightly each is set and why it broke there; a change previewed in a
    // copy before it is applied.
    id: "paged.typography",
    get title() {
      return t(M.typography);
    },
    component: TypographyPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  {
    // ADR 025 — the journal: a LOCAL flight recorder. Sits beside Problems
    // because they are the two halves of the same question and are read
    // together: Problems is what is wrong with the DOCUMENT, the journal is
    // what the PROGRAM did. Nothing here is ever transmitted.
    id: "paged.journal",
    get title() {
      return t(M.journal);
    },
    component: JournalPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // Editor ADR 291 — the document's data as a grid (data@1): tabs per
    // table, sort, filter, group, the fields bindings read; a first-run
    // guide while there is none.
    id: "paged.data",
    get title() {
      return t(M.data);
    },
    component: DataPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
  {
    // Editor ADR 1235 — the layout's variants, on the library's refs.
    id: "paged.variants",
    get title() {
      return t(M.variants);
    },
    component: VariantsPanel,
    defaultDock: "right",
  },
  {
    // ADR 180 — the local library: this document's versions (save = a
    // version; restore commits an old one again on top) and every document
    // kept in the browser's private file system.
    id: "paged.library",
    get title() {
      return t(M.library);
    },
    component: LibraryPanel,
    defaultDock: "right",
  },
  // ── Panel-gallery pass — CONCEPT panels (INDESIGN_PARITY.md).
  //    The four ●●● parity surfaces + the two in-scope output/a11y
  //    surfaces, shipped as kit-shaped honest seams with Concept
  //    badges + Target footnotes so the roadmap reads honestly.
  //    Window-menu reachable like every registered panel. ────────
  {
    // W3.A2 — LIVE Table panel: cell fill/insets/vert-justify/applied
    // styles + table style + row-height/col-width + insert/delete
    // row/column, driven by the table cell selection. Cell text edit
    // and row/col counts remain engine-v1 gaps (noted in-panel).
    id: "paged.table",
    get title() {
      return t(M.table);
    },
    component: TablePanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "panel-table-styles",
  },
  {
    // W2.4 — LIVE: the stop editor rides the whole-list
    // `paragraphTabStops` path (protocol v28).
    id: "paged.tabs",
    get title() {
      return t(M.tabs);
    },
    component: TabsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "ui-flow",
  },
  {
    // PARTIALLY LIVE — the glyph grid inserts via insertText at
    // the caret; font scope awaits the font registry.
    id: "paged.glyphs",
    get title() {
      return t(M.glyphs);
    },
    component: GlyphsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "panel-character",
  },
  {
    // W2.4 — PARTIALLY LIVE: list type + bullet glyph + numbering
    // format ride the v28 list-authoring text paths; list
    // definitions / level / position remain seams.
    id: "paged.bullets-numbering",
    get title() {
      return t(M.bulletsNumbering);
    },
    component: BulletsPanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "ui-rows",
  },
  {
    // W2.12 — LIVE: anchored-object position controls for a frame
    // anchored into a text story (the W1.16 AnchoredObjectSetting
    // surface). Non-anchored selection states it honestly.
    id: "paged.anchored",
    get title() {
      return t(M.anchored);
    },
    component: AnchoredPanel,
    defaultDock: "right",
    defaultGroup: "object",
    icon: "ui-pin",
  },
  {
    // Editor ADR 288 — Asset Export: page items, artboards and pages
    // at several scales as PNG, JPEG, WebP, TIFF, SVG and PDF. The id is
    // the dock slot of the former Object Export Options concept.
    id: "paged.object-export",
    get title() {
      return t(M.assetExport);
    },
    component: AssetExportPanel,
    defaultDock: "right",
    defaultGroup: "output",
    icon: "ui-export",
  },
  {
    // Style → HTML tag/CSS class/PDF tag mapping for EPUB + tagged
    // PDF.
    id: "paged.export-tagging",
    get title() {
      return t(M.exportTagging);
    },
    component: ExportTaggingPanel,
    defaultDock: "right",
    defaultGroup: "output",
    icon: "ui-export",
    // A concept: the mapping waits on style-level export-metadata writes.
    // Development builds only (ADR 207, amendment of 2026-12-17).
    unbacked: true,
  },
];
