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

// The panels that load when they are first shown.
//
// A panel the registry names with a static import is part of the editor's
// entry: its code is fetched and parsed before the first paint, whether or
// not it is ever opened. The panels here are opened from a menu or a
// command and are in no default layout, so each is a chunk of its own
// behind `React.lazy` (the entry's size is held by scripts/js-budget.mjs).
//
// Each export has the panel's own name and is what the registry
// (built-in-panels.tsx) renders; the panel's module keeps its component
// for the tests and for anything that mounts it directly.
//
// While the chunk loads the panel's place is empty and marked busy. A
// chunk that cannot be loaded (offline, a deploy that replaced the files)
// throws into the panel's error net (`PanelErrorBoundary`, which
// `PanelHost` puts around every panel): the panel says it stopped working,
// in its own place, and the rest of the editor goes on.
//
// A panel belongs here only when the registry is the one module that
// imports it; a module that also holds a command, a store or a constant
// another module imports stays in the entry whatever this file says.

import { Suspense, type ReactNode } from "react";

import { lazyPart } from "@paged-media/shell";
import type { PanelProps } from "@paged-media/shell";

function Deferred({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
      {children}
    </Suspense>
  );
}

const ScriptEditor = lazyPart(() =>
  import("./automation/script-editor").then((m) => ({
    default: m.ScriptEditorPanel,
  })),
);
export function ScriptEditorPanel(props: PanelProps) {
  return (
    <Deferred>
      <ScriptEditor {...props} />
    </Deferred>
  );
}

const GenerateImage = lazyPart(() =>
  import("./ml/generate-image-panel").then((m) => ({
    default: m.GenerateImagePanel,
  })),
);
export function GenerateImagePanel() {
  return (
    <Deferred>
      <GenerateImage />
    </Deferred>
  );
}

// The shell's AI Assistant (editor ADR 221), from the shell's own subpath
// for it: the shell's barrel loads with the page (Direct Layout BUD-2).
const Assistant = lazyPart(() =>
  import("@paged-media/shell/ai-assistant-ui").then((m) => ({
    default: m.AIAssistant,
  })),
);
export function AIAssistantPanel() {
  return (
    <Deferred>
      <Assistant />
    </Deferred>
  );
}

const Models = lazyPart(() =>
  import("./ml/models-panel").then((m) => ({ default: m.ModelsPanel })),
);
export function ModelsPanel() {
  return (
    <Deferred>
      <Models />
    </Deferred>
  );
}

const ImportReport = lazyPart(() =>
  import("./review/import-report-panel").then((m) => ({
    default: m.ImportReportPanel,
  })),
);
export function ImportReportPanel() {
  return (
    <Deferred>
      <ImportReport />
    </Deferred>
  );
}

const XRay = lazyPart(() =>
  import("./review/xray-panel").then((m) => ({ default: m.XRayPanel })),
);
export function XRayPanel() {
  return (
    <Deferred>
      <XRay />
    </Deferred>
  );
}

const Typography = lazyPart(() =>
  import("./type/typography-panel").then((m) => ({
    default: m.TypographyPanel,
  })),
);
export function TypographyPanel() {
  return (
    <Deferred>
      <Typography />
    </Deferred>
  );
}

const Journal = lazyPart(() =>
  import("./review/journal-panel").then((m) => ({ default: m.JournalPanel })),
);
export function JournalPanel() {
  return (
    <Deferred>
      <Journal />
    </Deferred>
  );
}

const Variants = lazyPart(() =>
  import("./pages/variants-panel").then((m) => ({ default: m.VariantsPanel })),
);
export function VariantsPanel() {
  return (
    <Deferred>
      <Variants />
    </Deferred>
  );
}

const Library = lazyPart(() =>
  import("./review/library-panel").then((m) => ({ default: m.LibraryPanel })),
);
export function LibraryPanel() {
  return (
    <Deferred>
      <Library />
    </Deferred>
  );
}

const TextWrap = lazyPart(() =>
  import("./type/text-wrap-panel").then((m) => ({
    default: m.TextWrapPanel,
  })),
);
export function TextWrapPanel() {
  return (
    <Deferred>
      <TextWrap />
    </Deferred>
  );
}

const Anchored = lazyPart(() =>
  import("./geometry/anchored-panel").then((m) => ({
    default: m.AnchoredPanel,
  })),
);
export function AnchoredPanel() {
  return (
    <Deferred>
      <Anchored />
    </Deferred>
  );
}

const Contract = lazyPart(() =>
  import("./output/contract-panel").then((m) => ({ default: m.ContractPanel })),
);
export function ContractPanel() {
  return (
    <Deferred>
      <Contract />
    </Deferred>
  );
}

const CheckWorkspace = lazyPart(() =>
  import("./output/check/check-workspace").then((m) => ({
    default: m.CheckWorkspacePanel,
  })),
);
export function CheckWorkspacePanel() {
  return (
    <Deferred>
      <CheckWorkspace />
    </Deferred>
  );
}

const ExportCenter = lazyPart(() =>
  import("./output/export-center-panel").then((m) => ({
    default: m.ExportCenterPanel,
  })),
);
export function ExportCenterPanel() {
  return (
    <Deferred>
      <ExportCenter />
    </Deferred>
  );
}

const Outputs = lazyPart(() =>
  import("./output/export-views").then((m) => ({
    default: m.OutputsPanel,
  })),
);
export function OutputsPanel(props: PanelProps) {
  return (
    <Deferred>
      <Outputs {...props} />
    </Deferred>
  );
}

const ExportInspector = lazyPart(() =>
  import("./output/export-views").then((m) => ({
    default: m.ExportInspectorPanel,
  })),
);
export function ExportInspectorPanel(props: PanelProps) {
  return (
    <Deferred>
      <ExportInspector {...props} />
    </Deferred>
  );
}

const ExportTagging = lazyPart(() =>
  import("./output/export-tagging-panel").then((m) => ({
    default: m.ExportTaggingPanel,
  })),
);
export function ExportTaggingPanel() {
  return (
    <Deferred>
      <ExportTagging />
    </Deferred>
  );
}

const AssetExport = lazyPart(() =>
  import("./output/asset-export-panel").then((m) => ({
    default: m.AssetExportPanel,
  })),
);
export function AssetExportPanel() {
  return (
    <Deferred>
      <AssetExport />
    </Deferred>
  );
}

const Actions = lazyPart(() =>
  import("./automation/actions-panel").then((m) => ({
    default: m.ActionsPanel,
  })),
);
export function ActionsPanel(props: PanelProps) {
  return (
    <Deferred>
      <Actions {...props} />
    </Deferred>
  );
}

const Data = lazyPart(() =>
  import("./data/data-panel").then((m) => ({ default: m.DataPanel })),
);
export function DataPanel() {
  return (
    <Deferred>
      <Data />
    </Deferred>
  );
}

const Template = lazyPart(() =>
  import("./data/template/template-panel").then((m) => ({
    default: m.TemplatePanel,
  })),
);
export function TemplatePanel() {
  return (
    <Deferred>
      <Template />
    </Deferred>
  );
}

const FindResults = lazyPart(() =>
  import("../find/find-results").then((m) => ({
    default: m.FindResultsPanel,
  })),
);
export function FindResultsPanel() {
  return (
    <Deferred>
      <FindResults />
    </Deferred>
  );
}

const DocumentMap = lazyPart(() =>
  import("./pages/document-map-panel").then((m) => ({
    default: m.DocumentMapPanel,
  })),
);
export function DocumentMapPanel(props: PanelProps) {
  return (
    <Deferred>
      <DocumentMap {...props} />
    </Deferred>
  );
}

const Stories = lazyPart(() =>
  import("./structure/stories-panel").then((m) => ({
    default: m.StoriesPanel,
  })),
);
export function StoriesPanel() {
  return (
    <Deferred>
      <Stories />
    </Deferred>
  );
}

// Direct Layout 20.01–20.04 — Reading order and the References family
// load when first shown.
const Articles = lazyPart(() =>
  import("./structure/articles-panel").then((m) => ({
    default: m.ArticlesPanel,
  })),
);
export function ArticlesPanel() {
  return (
    <Deferred>
      <Articles />
    </Deferred>
  );
}

const Inspector = lazyPart(() =>
  import("./inspector/inspector-panel").then((m) => ({
    default: m.InspectorPanel,
  })),
);
export function InspectorPanel() {
  return (
    <Deferred>
      <Inspector />
    </Deferred>
  );
}

const Appearance = lazyPart(() =>
  import("./appearance/appearance-panel").then((m) => ({
    default: m.AppearancePanel,
  })),
);
export function AppearancePanel() {
  return (
    <Deferred>
      <Appearance />
    </Deferred>
  );
}

const Effects = lazyPart(() =>
  import("./appearance/effects-panel").then((m) => ({
    default: m.EffectsPanel,
  })),
);
export function EffectsPanel() {
  return (
    <Deferred>
      <Effects />
    </Deferred>
  );
}

const Transparency = lazyPart(() =>
  import("./appearance/transparency-panel").then((m) => ({
    default: m.TransparencyPanel,
  })),
);
export function TransparencyPanel() {
  return (
    <Deferred>
      <Transparency />
    </Deferred>
  );
}

const PictureAdjustments = lazyPart(() =>
  import("./appearance/picture-adjustments-panel").then((m) => ({
    default: m.PictureAdjustmentsPanel,
  })),
);
export function PictureAdjustmentsPanel() {
  return (
    <Deferred>
      <PictureAdjustments />
    </Deferred>
  );
}

const Hyperlinks = lazyPart(() =>
  import("./structure/hyperlinks-panel").then((m) => ({
    default: m.HyperlinksPanel,
  })),
);
export function HyperlinksPanel() {
  return (
    <Deferred>
      <Hyperlinks />
    </Deferred>
  );
}

const Bookmarks = lazyPart(() =>
  import("./structure/bookmarks-panel").then((m) => ({
    default: m.BookmarksPanel,
  })),
);
export function BookmarksPanel() {
  return (
    <Deferred>
      <Bookmarks />
    </Deferred>
  );
}

const CrossReferences = lazyPart(() =>
  import("./structure/cross-references-panel").then((m) => ({
    default: m.CrossReferencesPanel,
  })),
);
export function CrossReferencesPanel() {
  return (
    <Deferred>
      <CrossReferences />
    </Deferred>
  );
}

const ObjectOptions = lazyPart(() =>
  import("./options/object-options-panel").then((m) => ({
    default: m.ObjectOptionsPanel,
  })),
);
export function ObjectOptionsPanel() {
  return (
    <Deferred>
      <ObjectOptions />
    </Deferred>
  );
}

const Attributes = lazyPart(() =>
  import("./output/attributes-panel").then((m) => ({
    default: m.AttributesPanel,
  })),
);
export function AttributesPanel() {
  return (
    <Deferred>
      <Attributes />
    </Deferred>
  );
}

const Artboards = lazyPart(() =>
  import("./pages/artboards-panel").then((m) => ({
    default: m.ArtboardsPanel,
  })),
);
export function ArtboardsPanel() {
  return (
    <Deferred>
      <Artboards />
    </Deferred>
  );
}

const Comments = lazyPart(() =>
  import("./review/comments-panel").then((m) => ({ default: m.CommentsPanel })),
);
export function CommentsPanel() {
  return (
    <Deferred>
      <Comments />
    </Deferred>
  );
}

const Bullets = lazyPart(() =>
  import("./type/bullets-panel").then((m) => ({ default: m.BulletsPanel })),
);
export function BulletsPanel() {
  return (
    <Deferred>
      <Bullets />
    </Deferred>
  );
}

const TextFields = lazyPart(() =>
  import("./type/text-fields-panel").then((m) => ({
    default: m.TextFieldsPanel,
  })),
);
export function TextFieldsPanel() {
  return (
    <Deferred>
      <TextFields />
    </Deferred>
  );
}

const TextVariables = lazyPart(() =>
  import("./type/text-variables-panel").then((m) => ({
    default: m.TextVariablesPanel,
  })),
);
export function TextVariablesPanel() {
  return (
    <Deferred>
      <TextVariables />
    </Deferred>
  );
}

const Table = lazyPart(() =>
  import("./tables/table-panel").then((m) => ({ default: m.TablePanel })),
);
export function TablePanel() {
  return (
    <Deferred>
      <Table />
    </Deferred>
  );
}

const Preflight = lazyPart(() =>
  import("./output/preflight-panel").then((m) => ({
    default: m.PreflightPanel,
  })),
);
export function PreflightPanel() {
  return (
    <Deferred>
      <Preflight />
    </Deferred>
  );
}

const PublicationHealth = lazyPart(() =>
  import("./output/publication-health-panel").then((m) => ({
    default: m.PublicationHealthPanel,
  })),
);
export function PublicationHealthPanel() {
  return (
    <Deferred>
      <PublicationHealth />
    </Deferred>
  );
}

const Separations = lazyPart(() =>
  import("./output/separations-panel").then((m) => ({
    default: m.SeparationsPanel,
  })),
);
export function SeparationsPanel() {
  return (
    <Deferred>
      <Separations />
    </Deferred>
  );
}

const Info = lazyPart(() =>
  import("./inspector/info-panel").then((m) => ({ default: m.InfoPanel })),
);
export function InfoPanel() {
  return (
    <Deferred>
      <Info />
    </Deferred>
  );
}

const Conditions = lazyPart(() =>
  import("./type/conditions-panel").then((m) => ({
    default: m.ConditionsPanel,
  })),
);
export function ConditionsPanel() {
  return (
    <Deferred>
      <Conditions />
    </Deferred>
  );
}

const ConditionSets = lazyPart(() =>
  import("./type/condition-sets-panel").then((m) => ({
    default: m.ConditionSetsPanel,
  })),
);
export function ConditionSetsPanel() {
  return (
    <Deferred>
      <ConditionSets />
    </Deferred>
  );
}

const TextFrameOptions = lazyPart(() =>
  import("./type/text-frame-options-panel").then((m) => ({
    default: m.TextFrameOptionsPanel,
  })),
);
export function TextFrameOptionsPanel() {
  return (
    <Deferred>
      <TextFrameOptions />
    </Deferred>
  );
}

const ConditionOptions = lazyPart(() =>
  import("./type/condition-details").then((m) => ({
    default: m.ConditionOptionsPanel,
  })),
);
export function ConditionOptionsPanel() {
  return (
    <Deferred>
      <ConditionOptions />
    </Deferred>
  );
}

const NumberingListOptions = lazyPart(() =>
  import("./type/named-lists").then((m) => ({
    default: m.NumberingListOptionsPanel,
  })),
);
export function NumberingListOptionsPanel() {
  return (
    <Deferred>
      <NumberingListOptions />
    </Deferred>
  );
}

const Fonts = lazyPart(() =>
  import("./type/fonts-panel").then((m) => ({ default: m.FontsPanel })),
);
export function FontsPanel() {
  return (
    <Deferred>
      <Fonts />
    </Deferred>
  );
}

const Glyphs = lazyPart(() =>
  import("./type/glyphs-panel").then((m) => ({ default: m.GlyphsPanel })),
);
export function GlyphsPanel() {
  return (
    <Deferred>
      <Glyphs />
    </Deferred>
  );
}

const Index = lazyPart(() =>
  import("./type/index-panel").then((m) => ({ default: m.IndexPanel })),
);
export function IndexPanel() {
  return (
    <Deferred>
      <Index />
    </Deferred>
  );
}

const Tabs = lazyPart(() =>
  import("./type/tabs-panel").then((m) => ({ default: m.TabsPanel })),
);
export function TabsPanel() {
  return (
    <Deferred>
      <Tabs />
    </Deferred>
  );
}

const Constraints = lazyPart(() =>
  import("./output/constraints-panel").then((m) => ({
    default: m.ConstraintsPanel,
  })),
);
export function ConstraintsPanel() {
  return (
    <Deferred>
      <Constraints />
    </Deferred>
  );
}

const LazyKeyboardShortcutsPanel = lazyPart(() =>
  import("./automation/keyboard-shortcuts-panel").then((m) => ({
    default: m.KeyboardShortcutsPanel,
  })),
);
export function KeyboardShortcutsPanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyKeyboardShortcutsPanel {...props} />
    </Deferred>
  );
}

const LazyInkManagerPanel = lazyPart(() =>
  import("./color/ink-manager-panel").then((m) => ({
    default: m.InkManagerPanel,
  })),
);
export function InkManagerPanel() {
  return (
    <Deferred>
      <LazyInkManagerPanel />
    </Deferred>
  );
}

const LazyDataGridPanel = lazyPart(() =>
  import("./data/generated-pages").then((m) => ({
    default: m.GeneratedPagesPanel,
  })),
);
export function DataGridPanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyDataGridPanel {...props} />
    </Deferred>
  );
}

const LazyDataSourcePanel = lazyPart(() =>
  import("./data/data-views").then((m) => ({ default: m.DataSourcePanel })),
);
export function DataSourcePanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyDataSourcePanel {...props} />
    </Deferred>
  );
}

const LazyTemplateFormPanel = lazyPart(() =>
  import("./data/template/form-panel").then((m) => ({
    default: m.TemplateFormPanel,
  })),
);
export function TemplateFormPanel() {
  return (
    <Deferred>
      <LazyTemplateFormPanel />
    </Deferred>
  );
}

const LazyComponentLibraryPanel = lazyPart(() =>
  import("./dev/stub-panels").then((m) => ({
    default: m.ComponentLibraryPanel,
  })),
);
export function ComponentLibraryPanel() {
  return (
    <Deferred>
      <LazyComponentLibraryPanel />
    </Deferred>
  );
}

const LazyReplPanel = lazyPart(() =>
  import("./dev/repl-panel").then((m) => ({ default: m.ReplPanel })),
);
export function ReplPanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyReplPanel {...props} />
    </Deferred>
  );
}

const LazySchemaListDemoPanel = lazyPart(() =>
  import("./dev/schema-list-demo-panel").then((m) => ({
    default: m.SchemaListDemoPanel,
  })),
);
export function SchemaListDemoPanel() {
  return (
    <Deferred>
      <LazySchemaListDemoPanel />
    </Deferred>
  );
}

const LazySchemaTreeDemoPanel = lazyPart(() =>
  import("./dev/schema-tree-demo-panel").then((m) => ({
    default: m.SchemaTreeDemoPanel,
  })),
);
export function SchemaTreeDemoPanel() {
  return (
    <Deferred>
      <LazySchemaTreeDemoPanel />
    </Deferred>
  );
}

const LazyAlignPanel = lazyPart(() =>
  import("./geometry/align-panel").then((m) => ({ default: m.AlignPanel })),
);
export function AlignPanel() {
  return (
    <Deferred>
      <LazyAlignPanel />
    </Deferred>
  );
}

const LazyFrameFittingPanel = lazyPart(() =>
  import("./geometry/frame-fitting-panel").then((m) => ({
    default: m.FrameFittingPanel,
  })),
);
export function FrameFittingPanel() {
  return (
    <Deferred>
      <LazyFrameFittingPanel />
    </Deferred>
  );
}

const LazyObjectTransformPanel = lazyPart(() =>
  import("./geometry/object-transform-panel").then((m) => ({
    default: m.ObjectTransformPanel,
  })),
);
export function ObjectTransformPanel() {
  return (
    <Deferred>
      <LazyObjectTransformPanel />
    </Deferred>
  );
}

const LazyPathfinderPanel = lazyPart(() =>
  import("./geometry/pathfinder-panel").then((m) => ({
    default: m.PathfinderPanel,
  })),
);
export function PathfinderPanel() {
  return (
    <Deferred>
      <LazyPathfinderPanel />
    </Deferred>
  );
}

const LazyControlPanel = lazyPart(() =>
  import("./inspector/control-panel").then((m) => ({
    default: m.ControlPanel,
  })),
);
export function ControlPanel() {
  return (
    <Deferred>
      <LazyControlPanel />
    </Deferred>
  );
}

const LazyHistoryPanel = lazyPart(() =>
  import("./review/history-panel").then((m) => ({ default: m.HistoryPanel })),
);
export function HistoryPanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyHistoryPanel {...props} />
    </Deferred>
  );
}

const LazyProblemsPanel = lazyPart(() =>
  import("./review/problems-panel").then((m) => ({ default: m.ProblemsPanel })),
);
export function ProblemsPanel() {
  return (
    <Deferred>
      <LazyProblemsPanel />
    </Deferred>
  );
}

const LazyLinksPanel = lazyPart(() =>
  import("./structure/links-panel").then((m) => ({ default: m.LinksPanel })),
);
export function LinksPanel() {
  return (
    <Deferred>
      <LazyLinksPanel />
    </Deferred>
  );
}

const LazyTreePanel = lazyPart(() =>
  import("./structure/tree-panel").then((m) => ({ default: m.TreePanel })),
);
export function TreePanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyTreePanel {...props} />
    </Deferred>
  );
}

const LazyCharacterStylesPanel = lazyPart(() =>
  import("./styles/character-styles-panel").then((m) => ({
    default: m.CharacterStylesPanel,
  })),
);
export function CharacterStylesPanel() {
  return (
    <Deferred>
      <LazyCharacterStylesPanel />
    </Deferred>
  );
}

const LazyCellStylesPanel = lazyPart(() =>
  import("./styles/cell-styles-panel").then((m) => ({
    default: m.CellStylesPanel,
  })),
);
export function CellStylesPanel() {
  return (
    <Deferred>
      <LazyCellStylesPanel />
    </Deferred>
  );
}

const LazyStyleOptionsPanel = lazyPart(() =>
  import("./styles/style-options-panel").then((m) => ({
    default: m.StyleOptionsPanel,
  })),
);
export function StyleOptionsPanel() {
  return (
    <Deferred>
      <LazyStyleOptionsPanel />
    </Deferred>
  );
}

const LazyObjectStylesPanel = lazyPart(() =>
  import("./styles/object-styles-panel").then((m) => ({
    default: m.ObjectStylesPanel,
  })),
);
export function ObjectStylesPanel() {
  return (
    <Deferred>
      <LazyObjectStylesPanel />
    </Deferred>
  );
}

const LazyTableStylesPanel = lazyPart(() =>
  import("./styles/table-styles-panel").then((m) => ({
    default: m.TableStylesPanel,
  })),
);
export function TableStylesPanel() {
  return (
    <Deferred>
      <LazyTableStylesPanel />
    </Deferred>
  );
}

const LazyZoomNavigatorPanel = lazyPart(() =>
  import("./view/zoom-navigator-panel").then((m) => ({
    default: m.ZoomNavigatorPanel,
  })),
);
export function ZoomNavigatorPanel(props: PanelProps) {
  return (
    <Deferred>
      <LazyZoomNavigatorPanel {...props} />
    </Deferred>
  );
}
