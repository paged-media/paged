/*
 * This file is part of paged (https://paged.media).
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

//! Protocol 92 (engine ADR 1390) — the direct editor's lookups: reads a
//! panel, a dialog or the control bar asks before it shows or changes
//! anything, one query each, answered alike on every door (the editor's
//! `requestLookup`, `paged.lookup`, `paged read lookup`, the plug-in
//! host's `document.lookup`). Nothing here changes the document.

mod cross_references;
mod declared_fonts;
mod export_tags;
mod find_place;
mod glyphs;
mod live_paint;
mod master_items;
mod numbering;
mod page_delete;
mod perspective;
mod section_headers;
mod tables;
mod usage;
mod wrap;

pub use cross_references::CrossReferenceResult;
pub use declared_fonts::DeclaredFont;
pub use export_tags::StyleExportTag;
pub use glyphs::GlyphCoverage;
pub use live_paint::{
    LivePaintChange, LivePaintEdge, LivePaintFace, LivePaintFacts, LivePaintGap, LivePaintInfo,
    LivePaintQuestion, LivePaintTarget, PaintedEdge, PaintedFace,
};
pub use master_items::MasterItemOnPage;
pub use numbering::ParagraphNumbering;
pub(crate) use page_delete::story_excerpt;
pub use page_delete::{BrokenThread, PageDeleteConsequences, PictureOnPage};
pub use perspective::{PerspectiveFacts, PerspectiveHandleAt, PerspectivePlaneAt};
pub use section_headers::{HeaderFrame, HeaderMaster, SectionHeaders};
pub use tables::{TableCellFacts, TableFacts};
pub(crate) use usage::text_variables_in;
pub use usage::{ConditionUse, PrintedField, SwatchUse, TextFieldKind, TextFieldOccurrence};
pub use wrap::WrapContour;

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use paged_wire::artwork_ops::PerspectiveHandle;
use paged_wire::brush_ops::BrushLibrary;
use paged_wire::recipe_ops::{
    BlendSettings, OnPathSettings, PatternSettings, RecipeKind, RepeatSettings,
};
use paged_wire::style_ops::{ArtworkColors, GraphicStyles, ItemAppearance, RecolorSettings};
use paged_wire::trace_ops::{ImageTrace, TracePlan, TraceSettings};
use paged_wire::ElementId;

use crate::channel::{Mutation, PathAnchorTriple};
use crate::model::CanvasModel;
use crate::PageId;

/// What a lookup asks.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum LookupQuery {
    /// Which characters of `text` the face `family`/`style` resolves to
    /// has no glyph for.
    GlyphCoverage {
        family: String,
        #[serde(default)]
        style: Option<String>,
        text: String,
    },
    /// The list each paragraph of a story is numbered in, with its level
    /// and label; `start`/`end` (story characters) keep the paragraphs
    /// the range touches.
    Numbering {
        story_id: String,
        #[serde(default)]
        start: Option<u32>,
        #[serde(default)]
        end: Option<u32>,
    },
    /// A table's shape: rows, columns, header and footer rows, each
    /// cell's span, cell style and overrides.
    Table {
        table_id: String,
        /// The story that holds the table; any story when absent.
        #[serde(default)]
        story_id: Option<String>,
    },
    /// Each condition's use: runs, characters and stories.
    ConditionUsage,
    /// Each swatch's and gradient's use by page items, text and styles.
    SwatchUsage,
    /// The text variables, fields and placeholders set in the text.
    TextFields {
        #[serde(default)]
        story_id: Option<String>,
    },
    /// v92 (engine ADR 1394) — each cross-reference: its source's place
    /// and text, its destination and that destination's page, and whether
    /// Update would write other words; `story_id` keeps one story's.
    CrossReferences {
        #[serde(default)]
        story_id: Option<String>,
    },
    /// v92 (engine ADR 1394) — the outline text wraps around page item
    /// `item_id` (an address or id): its wrap mode and the polygons text
    /// keeps out of, in page coordinates.
    WrapContour { item_id: String },
    /// v92 (engine ADR 1394) — the export tags the styles map to: each
    /// paragraph and character style's PDF tag (its own or `None`, the
    /// exporter's default then).
    ExportTags,
    /// v93 (engine ADR 1397) — the master items document page `page_id`
    /// shows: each one's address on its master, its box on the page and
    /// whether the page overrides it.
    MasterItems { page_id: String },
    /// Engine ADR 1500 — the fonts the document declares (an IDML's
    /// `Resources/Fonts.xml`): family, style, PostScript name, the status
    /// InDesign recorded and whether this editor has the family.
    DeclaredFonts,
    /// Engine ADR 1528 — the items an `alignItems` would move, and how far:
    /// what a panel shows before it is done. Empty when nothing would move,
    /// or when the operation would be refused.
    AlignMoves {
        align: paged_wire::item_ops::AlignItems,
    },
    /// Engine ADR 1529 — the guides a `createGuides` would make, before it is
    /// done; none when its gutters leave no room.
    GuideGrid {
        grid: paged_wire::composite_ops::CreateGuides,
    },
    /// Engine ADR 1529 — where an `arrangeArtboards` would put every page,
    /// before it is done; empty when it would be refused.
    ArtboardGrid { columns: u32, spacing: f32 },
    /// Engine ADR 1529 — the point on the page a `cutPathAt` would cut at,
    /// before it is done; none where it cuts nothing.
    PathCut {
        cut: paged_wire::composite_ops::CutPathAt,
    },
    /// Engine ADR 1550 — the paths an operation would draw or leave, before it
    /// is done, in points from the corner of `page`.
    Outlines { of: Box<Mutation>, page: PageId },
    /// Engine ADR 1551 — the document's recipes in the order they are updated,
    /// or those `of` some items belong to: what each was made from, its
    /// settings and what it made.
    Recipes {
        #[serde(default)]
        of: Vec<ElementId>,
    },
    /// Engine ADR 1552 — what the paths of the live paint group `recipe`
    /// divide the page into: its regions, edges and gaps as the paths are
    /// now, and what an update would ask or take away.
    LivePaint { recipe: String },
    /// Engine ADR 1554 — the perspective grid of every page that has one, or
    /// of `page`: its planes, their lines and the points that can be moved.
    /// With `handle` and `to`, as `setPerspectiveGrid` would leave it.
    PerspectiveGrids {
        #[serde(default)]
        page: Option<PageId>,
        #[serde(default)]
        handle: Option<PerspectiveHandle>,
        #[serde(default)]
        to: Option<[f32; 2]>,
    },
    /// Engine ADR 1558 — the colours some artwork uses, the most used first,
    /// and what `recolorArtwork` would make of them.
    ArtworkColors {
        items: Vec<ElementId>,
        #[serde(default)]
        settings: Option<RecolorSettings>,
    },
    /// Engine ADR 1559 — how items are painted, or every item of the
    /// document: the fills and strokes of each and the graphic style it
    /// follows.
    Appearances {
        #[serde(default)]
        items: Vec<ElementId>,
    },
    /// Engine ADR 1560 — the traced pictures of the document, or those
    /// `items` are or were traced from. `changed`: only the live ones whose
    /// picture is another now, or shown otherwise.
    ImageTraces {
        #[serde(default)]
        items: Vec<ElementId>,
        #[serde(default)]
        changed: bool,
    },
    /// Engine ADR 1560 — what `traceImage` would do with `settings`, and what
    /// it would read; without `item` only what the settings come to.
    TracePlan {
        #[serde(default)]
        item: Option<ElementId>,
        #[serde(default)]
        settings: Option<TraceSettings>,
    },
    /// Engine ADR 1561 — the brushes and width profiles a stroke can take:
    /// the program's and the document's.
    Brushes {},
    /// Engine ADR 1559 — the graphic styles of the document, what follows
    /// each and what of that has been changed since. `file`: with the text of
    /// a file of these styles, of all when it names none.
    GraphicStyles {
        #[serde(default)]
        file: Option<Vec<String>>,
    },
    /// Engine ADR 1533 — the document's design constraints, measured:
    /// whether each holds, what was measured on which boxes, and the fix
    /// that would make it hold. `ids` keeps those.
    Constraints {
        #[serde(default)]
        ids: Option<Vec<String>>,
    },
    /// Engine ADR 1581 — the sections of a document whose stories make pages
    /// as they grow, with the headers and footers their pages show.
    SectionHeaders,
}

/// What an operation would draw.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlannedOutlines {
    pub outlines: Vec<PlannedOutline>,
    /// Why it would be refused; none when it would be done.
    pub refusal: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlannedOutline {
    /// The item it is of, for one that moves; none for a new one.
    pub item: Option<ElementId>,
    pub anchors: Vec<PathAnchorTriple>,
    pub subpath_starts: Vec<u32>,
    pub subpath_open: Vec<bool>,
}

/// A recipe of the document, with every setting as it is used.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct RecipeInfo {
    pub id: String,
    pub kind: RecipeKind,
    pub name: String,
    /// What it is made from, in its order.
    pub sources: Vec<ElementId>,
    /// What it made: copies, tiles or steps.
    pub made: Vec<ElementId>,
    /// The path a blend follows or objects stand on; the frame that clips a
    /// repeat.
    pub aside: Option<ElementId>,
    /// Its settings, in the field of its kind.
    pub repeat: Option<RepeatSettings>,
    pub pattern: Option<PatternSettings>,
    pub blend: Option<BlendSettings>,
    pub on_path: Option<OnPathSettings>,
    pub live_paint: Option<LivePaintInfo>,
    /// The length of the line a blend or objects on a path follow, in points.
    pub length: Option<f64>,
    /// The swatch a pattern was last saved as.
    pub swatch: Option<String>,
    /// Another one when an item it is made from has changed.
    pub state: String,
}

/// A lookup's answer: `kind` names the query's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", tag = "kind", content = "answer")]
pub enum LookupAnswer {
    GlyphCoverage(GlyphCoverage),
    Numbering(Vec<ParagraphNumbering>),
    /// `None` when no table has the id.
    Table(Option<TableFacts>),
    ConditionUsage(Vec<ConditionUse>),
    SwatchUsage(Vec<SwatchUse>),
    TextFields(Vec<TextFieldOccurrence>),
    CrossReferences(Vec<CrossReferenceResult>),
    /// `None` when no page item has the id.
    WrapContour(Option<WrapContour>),
    ExportTags(Vec<StyleExportTag>),
    MasterItems(Vec<MasterItemOnPage>),
    DeclaredFonts(Vec<DeclaredFont>),
    AlignMoves(Vec<paged_wire::item_ops::ItemMove>),
    GuideGrid(Option<Vec<paged_wire::composite_ops::PlannedGuide>>),
    ArtboardGrid(Vec<paged_wire::composite_ops::PlacedPage>),
    PathCut(Option<[f32; 2]>),
    Outlines(PlannedOutlines),
    Recipes(Vec<RecipeInfo>),
    LivePaint(LivePaintFacts),
    PerspectiveGrids(Vec<PerspectiveFacts>),
    ArtworkColors(ArtworkColors),
    Appearances(Vec<ItemAppearance>),
    GraphicStyles(GraphicStyles),
    Brushes(BrushLibrary),
    ImageTraces(Vec<ImageTrace>),
    TracePlan(TracePlan),
    Constraints(Vec<crate::constraints::ConstraintResult>),
    SectionHeaders(Vec<SectionHeaders>),
}

impl CanvasModel {
    /// Answers `query` from the document as it stands.
    pub fn lookup(&self, query: &LookupQuery) -> LookupAnswer {
        match query {
            LookupQuery::GlyphCoverage {
                family,
                style,
                text,
            } => LookupAnswer::GlyphCoverage(self.glyph_coverage(family, style.as_deref(), text)),
            LookupQuery::Numbering {
                story_id,
                start,
                end,
            } => LookupAnswer::Numbering(self.paragraph_numbering(story_id, *start, *end)),
            LookupQuery::Table { table_id, story_id } => {
                LookupAnswer::Table(self.table_facts(table_id, story_id.as_deref()))
            }
            LookupQuery::ConditionUsage => LookupAnswer::ConditionUsage(self.condition_usage()),
            LookupQuery::SwatchUsage => LookupAnswer::SwatchUsage(self.swatch_usage()),
            LookupQuery::TextFields { story_id } => {
                LookupAnswer::TextFields(self.text_fields(story_id.as_deref()))
            }
            LookupQuery::CrossReferences { story_id } => {
                LookupAnswer::CrossReferences(self.cross_reference_results(story_id.as_deref()))
            }
            LookupQuery::WrapContour { item_id } => {
                LookupAnswer::WrapContour(self.wrap_contour(item_id))
            }
            LookupQuery::ExportTags => LookupAnswer::ExportTags(self.export_tags()),
            LookupQuery::MasterItems { page_id } => {
                LookupAnswer::MasterItems(self.master_items_on_page(page_id))
            }
            LookupQuery::DeclaredFonts => LookupAnswer::DeclaredFonts(self.declared_fonts()),
            LookupQuery::AlignMoves { align } => {
                LookupAnswer::AlignMoves(self.align_preview(align))
            }
            LookupQuery::GuideGrid { grid } => LookupAnswer::GuideGrid(self.guide_grid(grid).ok()),
            LookupQuery::ArtboardGrid { columns, spacing } => LookupAnswer::ArtboardGrid(
                self.artboard_grid(*columns, *spacing).unwrap_or_default(),
            ),
            LookupQuery::PathCut { cut } => LookupAnswer::PathCut(self.path_cut_point(cut)),
            LookupQuery::Outlines { of, page } => {
                LookupAnswer::Outlines(self.planned_outlines(of, page))
            }
            LookupQuery::Recipes { of } => LookupAnswer::Recipes(self.recipe_infos(of)),
            LookupQuery::LivePaint { recipe } => {
                LookupAnswer::LivePaint(self.live_paint_facts(recipe))
            }
            LookupQuery::PerspectiveGrids { page, handle, to } => {
                let drag = handle.zip(*to);
                LookupAnswer::PerspectiveGrids(self.perspective_facts(page.as_ref(), drag))
            }
            LookupQuery::ArtworkColors { items, settings } => {
                LookupAnswer::ArtworkColors(self.artwork_colors(items, settings.as_ref()))
            }
            LookupQuery::Appearances { items } => {
                LookupAnswer::Appearances(self.appearances(items))
            }
            LookupQuery::ImageTraces { items, changed } => {
                LookupAnswer::ImageTraces(self.image_traces(items, *changed))
            }
            LookupQuery::TracePlan { item, settings } => {
                LookupAnswer::TracePlan(self.trace_plan(item.as_ref(), settings.as_ref()))
            }
            LookupQuery::Brushes {} => LookupAnswer::Brushes(self.brush_library()),
            LookupQuery::GraphicStyles { file } => {
                LookupAnswer::GraphicStyles(self.graphic_styles(file.as_deref()))
            }
            LookupQuery::Constraints { ids } => {
                LookupAnswer::Constraints(crate::constraints::measure(self, ids.as_deref()))
            }
            LookupQuery::SectionHeaders => LookupAnswer::SectionHeaders(self.section_headers()),
        }
    }
}
