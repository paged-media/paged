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

//! # sheet-xlsx — XLSX I/O with the preservation invariant (spec §10)
//!
//! Round-trip-first XLSX: a full OPC/zip + SpreadsheetML parse layer, the
//! preservation invariant ("Paged never destroys a workbook"), and a writer
//! whose zero-edit round-trip is **per-part byte-identical** (the dropped
//! `calcChain.xml` excepted — ruling `sheet.xlsx.calcchain.drop`).
//!
//! ## Architecture
//!
//! - [`opc`]  — the zip container: ordered [`opc::PartEntry`] list +
//!   `[Content_Types].xml`. Understood parts are `Modeled`; everything else
//!   is `Opaque` (preserved byte-identical). The read, with its memory
//!   budget, is the shared `paged-ooxml` crate's.
//! - [`rels`] — `.rels` relationship resolution (root → workbook → parts).
//! - [`parts`] — the four understood parts: `workbook`, `worksheet`,
//!   `shared_strings`, `styles`.
//! - [`preserve`] — captured unknown `<worksheet>` subtrees for re-emission
//!   on a dirty re-encode.
//! - [`write`] — the writer (lazy-verbatim + dirty re-encode + calcChain
//!   drop).
//!
//! ## Dependency rule
//!
//! `sheet-xlsx -> sheet-core` only. Formulas are **not** parsed here (that
//! is the consumer `sheet-js`'s job): the raw `<f>` text of every formula
//! cell is exposed in [`XlsxDocument::formula_texts`], keyed by
//! `(sheet, row, col)`. The consumer parses these into model
//! `FormulaId`s on load and writes printed text back before save.

pub mod cf_edit;
pub mod chart_write;
pub mod comment_edit;
pub mod defined_names;
pub mod doc_style_map;
pub mod error;
pub mod kind;
pub mod links;
pub mod minimal;
#[cfg(feature = "ods")]
pub mod ods;
pub mod opc;
pub mod parts;
mod patch;
pub mod preserve;
mod protect_doc;
pub mod rels;
pub mod sheet_doc;
pub mod sheet_package;
pub mod sheet_refs;
pub mod sheet_view;
mod shift;
pub mod splice;
pub mod structure;
pub mod style_edit;
pub mod table_doc;
pub mod table_style;
pub mod threaded;
pub mod write;
pub mod ws_child;
pub mod xtree;

pub use error::XlsxError;

/// The total number of uncompressed bytes [`XlsxDocument::open`] will read
/// from one package (1 GiB, `paged-ooxml`'s budget for every OOXML module).
/// Past it the open fails with [`XlsxError::Budget`]; a wasm32 host could not
/// hold more anyway.
pub const MAX_UNCOMPRESSED_BYTES: u64 = paged_ooxml::MAX_UNCOMPRESSED_BYTES;
pub use parts::chart::{ParsedChart as XlsxChart, SheetResolver as ChartSheetResolver};
pub use parts::comments::{CellComment, SheetComments};
pub use parts::conditional_format::{
    CfBlock, CfOperator, CfRule, CfRuleKind, ColorScale, DataBar, SheetConditionalFormats,
};
pub use parts::data_validation::{DataValidation, DvKind, SheetDataValidations};
pub use parts::external_link::{ExternalBook, ExternalLinks};
pub use parts::freeze::FreezePanes;
pub use parts::shared_strings::{RichRun, RichText};
pub use parts::styles::{VisualStyle, VisualStyles};
pub use style_edit::{EdgePatch, GradientPatch, StyleExt, StylePatch};

use opc::{ModeledKind, OpcContainer, PartEntry};
use parts::chart::{ParsedChart, SheetResolver};
use rels::{
    parse_rels, part_dir, rels_part_name, resolve_target, Relationships, REL_CHART, REL_CHARTSHEET,
    REL_CHART_EX, REL_COMMENTS, REL_DRAWING, REL_EXTERNAL_LINK, REL_OFFICE_DOCUMENT,
    REL_SHARED_STRINGS, REL_STYLES, REL_TABLE,
};
use sheet_core::cell::{Cell, StyleId};
use sheet_core::{SheetId, SheetModel};
use sheet_doc::SheetBinding;
use std::collections::BTreeMap;

/// An open XLSX workbook: the parsed [`SheetModel`], the raw formula text per
/// cell, and (privately) the OPC container + per-sheet bindings that make a
/// faithful re-write possible.
pub struct XlsxDocument {
    /// The parsed workbook model.
    pub model: SheetModel,
    /// The package's document properties (`docProps/core.xml`, `app.xml`:
    /// title, author, dates, producing application) as `(name, text)` in file
    /// order (`paged_ooxml::docprops`). Read only: both parts stay opaque and
    /// are written back as they were. The sheet has no engine document to
    /// carry them; a host reads them here.
    pub properties: Vec<(String, String)>,
    /// Raw formula text per cell `(sheet, row, col)` — sheet-xlsx does NOT
    /// parse formulas (dep rule: xlsx -> core only). The consumer (sheet-js)
    /// parses these into model `FormulaId`s on load and writes printed text
    /// back here before save for edited cells.
    pub formula_texts: BTreeMap<(SheetId, u32, u32), String>,

    /// The interpreted visual style model (M1 style-map track, spec §8.3),
    /// keyed by the resolved `StyleId`. Built from `styles.xml`'s
    /// font/fill/border sub-tables, kept SEPARATE from the frozen `CellStyle`
    /// (whose `font`/`fill`/`border` stay opaque `u32` slots). The lowering
    /// reads this to build the IR-v2 styles table; it is read-only derived
    /// state, never written back (round-trip stays verbatim).
    pub visual_styles: parts::styles::VisualStyles,

    /// The differential-format (`<dxfs>`) table from `styles.xml`, indexed by
    /// `dxfId` (M2 conditional-formatting track, spec §10.4). Each entry is the
    /// OVERRIDE a matched `cfRule` applies on top of the cell's base style. The
    /// lowering pairs this with [`conditional_formats`](Self::conditional_formats)
    /// to fold cf matches into the lowered style. Read-only derived state.
    pub dxfs: Vec<parts::styles::VisualStyle>,

    /// The differential formats as the visual model holds them (W2.2):
    /// unresolved colours, explicit "off" facets and the number format —
    /// what conditional-format evaluation merges.
    pub dxf_models: Vec<sheet_core::DifferentialFormat>,

    /// Parsed conditional-format blocks per sheet (M2 track, spec §10.4),
    /// derived from each worksheet's captured `<conditionalFormatting>`
    /// subtrees. ADDITIVE: the subtrees STILL round-trip byte-identical via the
    /// verbatim capture (preserve.rs); this is read-only derived state for
    /// lowering, never written back. A sheet with no conditional formatting has
    /// no entry.
    pub conditional_formats: BTreeMap<SheetId, parts::conditional_format::SheetConditionalFormats>,

    /// The full conditional-formatting model per sheet (W2.4, sheet ADR
    /// 520): every rule kind and the `x14` extension, what the evaluator
    /// (`sheet_calc::cf`) and the authoring API work on.
    pub cf_models: BTreeMap<SheetId, sheet_core::condfmt::SheetCf>,

    /// Parsed DrawingML charts (M2 charts track, spec §8.4), discovered through
    /// each worksheet `.rels`' `/drawing` → drawing `.rels`' `/chart` chain and
    /// parsed into the FROZEN `sheet_chart::ChartModel`. ADDITIVE + READ-ONLY:
    /// the chart + drawing PARTS stay OPAQUE OPC parts (never promoted), so they
    /// re-emit byte-identical on round-trip (preservation invariant, spec
    /// §10.2); this model exists for `sheet-js` to LIST + RENDER charts, never
    /// for re-emit. Document order across sheets.
    pub charts: Vec<ParsedChart>,

    /// The sheets that are chartsheets (a tab that is one chart). They load
    /// as empty sheets, so references and indexes stay as they were; their
    /// chart carries `chartsheet: true`.
    pub chartsheets: std::collections::BTreeSet<SheetId>,

    /// The sparkline groups of each worksheet (`x14:sparklineGroups`).
    pub sparklines: BTreeMap<SheetId, Vec<sheet_chart::SparklineGroup>>,

    /// The workbook theme's twelve colours in DrawingML order (dk1, lt1,
    /// dk2, lt2, accent1–6, hlink, folHlink) for the charts, when the
    /// workbook has a theme part.
    pub chart_theme: Option<[u32; 12]>,

    /// The workbook's document chart style (sheet ADR 525): the role
    /// references and series palette every chart follows where it does not
    /// override them, read from the paged extension of `workbook.xml` and
    /// spliced back by [`set_chart_style`](Self::set_chart_style).
    pub chart_style: sheet_chart::style::ChartStyle,

    /// The CACHED values of every referenced external workbook (M3
    /// external-link reads, spec §13; the no-network ruling §1.1), indexed by
    /// the workbook's `<externalReferences>` order — the `[n]` external-book
    /// index a formula uses (`=[1]Sheet1!A1`). ADDITIVE + READ-ONLY + CACHED-
    /// ONLY: external links are NEVER followed (no network, no file access).
    /// Each `externalLinkN.xml` part stays OPAQUE (never promoted), so it
    /// re-emits byte-identical on round-trip (preservation invariant, spec
    /// §10.2). This model exists for a consumer to resolve an external
    /// reference to its cached value
    /// (`sheet_calc::external::resolve_cached`), never for re-emit. Empty when
    /// the workbook references no external books (the common case).
    pub external_links: ExternalLinks,

    /// Frozen-pane split per sheet (spec §8.1 — the sheets-mode grid view),
    /// derived from each worksheet's captured `<sheetViews><pane>` subtree.
    /// ADDITIVE + READ-ONLY: the `<sheetViews>` subtree STILL round-trips
    /// byte-identical via the verbatim capture (preserve.rs); this is read-only
    /// derived state for the grid surface, never written back. A sheet with no
    /// frozen pane has no entry (the common case).
    pub freeze_panes: BTreeMap<SheetId, parts::freeze::FreezePanes>,

    /// Data-validation rules per sheet — READ-ONLY INVENTORY, NEVER ENFORCED OR
    /// RENDERED (spec §1.1/§11/T∞: data validation is on the permanent
    /// exclusion list; it round-trips preserved but is "never interpreted,
    /// rendered, or editable"). Derived from each worksheet's captured
    /// `<dataValidations>` subtree (AfterSheetData), which STILL round-trips
    /// byte-identical via the verbatim capture (preserve.rs). This exists ONLY
    /// so a panel can SHOW that the workbook carries validations Paged preserves
    /// but does not enforce (preservation transparency, not interpretation). A
    /// sheet with no `<dataValidations>` has no entry.
    pub data_validations: BTreeMap<SheetId, parts::data_validation::SheetDataValidations>,

    /// Cell comments / notes per sheet (preserve-first; spec §10.2). Derived
    /// from each worksheet's referenced `xl/commentsN.xml` part (resolved
    /// through the worksheet's own `.rels`). ADDITIVE + READ-ONLY: the
    /// `commentsN.xml` part + its companion `vmlDrawing*.vml` stay OPAQUE OPC
    /// parts (never promoted), so they re-emit BYTE-IDENTICAL on round-trip
    /// (preservation invariant, spec §10.2); this model exists for the grid
    /// indicator + the panel display, never for re-emit. Authoring is
    /// preserve-first (we read + show, never rewrite the part). A sheet with no
    /// comments part has no entry.
    pub comments: BTreeMap<SheetId, parts::comments::SheetComments>,

    /// What-if data tables per sheet (`<f t="dataTable">`, sheet ADR 517),
    /// in document order. The result cells hold their values like any cell;
    /// the consumer recomputes them.
    pub data_tables: BTreeMap<SheetId, Vec<parts::worksheet::DataTableDef>>,

    /// The shared strings as read (`t="s"` indexes): a saved cell whose text
    /// is still its shared string keeps the index, and with it any rich-text
    /// runs (patch.rs).
    shared_strings: Vec<compact_str::CompactString>,
    /// The sharedStrings part name, when the package has one.
    shared_part: Option<String>,
    /// The OPC container (ordered parts + content types) for re-write.
    container: OpcContainer,
    /// Worksheet bindings: model sheet -> part name + captured subtrees.
    bindings: Vec<SheetBinding>,
    /// The workbook part name (`xl/workbook.xml`) — the structure writes
    /// (`structure.rs`) splice it.
    workbook_part: String,
    /// The workbook `.rels` part name.
    wb_rels_part: String,
    /// The calc settings as LOADED: `save` re-emits `<calcPr>` only when the
    /// model's iteration knobs differ from these.
    loaded_calc: sheet_core::calc_settings::CalcSettings,
    /// The styles part name, when the package has one (Wave 6: style
    /// authoring splices it, or creates it).
    styles_part: Option<String>,
    /// The cell-metadata part (`xl/metadata.xml`), when the package has one.
    metadata_part: Option<String>,
    /// The `cm=` value that marks a dynamic-array formula, once the metadata
    /// part has (or was given) such a record.
    dynamic_cm: Option<u32>,
}

/// Every dynamic-array anchor a save writes, with its area: the consumer's
/// spills plus the array formulas the workbook marks dynamic (whose root does
/// not spill, so they keep their saved area).
fn dynamic_array_anchors(
    model: &SheetModel,
    spills: &BTreeMap<(SheetId, u32, u32), (u32, u32)>,
) -> BTreeMap<(SheetId, u32, u32), (u32, u32)> {
    let mut out = spills.clone();
    for (sid, ws) in model.sheets.iter().enumerate() {
        for key in &ws.dynamic_arrays {
            if let Some(area) = ws.array_formulas.get(key) {
                out.insert((sid as SheetId, key.0, key.1), *area);
            }
        }
    }
    out
}

/// A name→id resolver over the workbook's sheet list, for chart `c:f` refs.
struct ModelSheetResolver<'a> {
    model: &'a SheetModel,
}

impl SheetResolver for ModelSheetResolver<'_> {
    fn resolve(&self, name: &str) -> Option<SheetId> {
        self.model.sheet_id(name)
    }
    fn defined(&self, name: &str) -> Option<String> {
        parts::chart::defined_reference(self.model, name)
    }
}

impl XlsxDocument {
    /// Parse `bytes` into a workbook. Understood parts populate the model;
    /// everything else is preserved opaquely. Errors only on content that is
    /// not a usable SpreadsheetML package at all (never on *unknown* content).
    pub fn open(bytes: &[u8]) -> Result<XlsxDocument, XlsxError> {
        Self::from_container(OpcContainer::read(bytes)?)
    }

    /// [`open`](Self::open) for a package already unpacked.
    pub(crate) fn from_container(mut container: OpcContainer) -> Result<XlsxDocument, XlsxError> {
        container.reindex();

        // 1. Root rels -> the officeDocument (workbook) part.
        let root_rels_bytes = container
            .part("_rels/.rels")
            .ok_or_else(|| XlsxError::Structure("missing _rels/.rels".into()))?
            .bytes()
            .to_vec();
        let root_rels = parse_rels(&root_rels_bytes)?;
        let wb_target = root_rels
            .by_type_suffix(REL_OFFICE_DOCUMENT)
            .ok_or_else(|| XlsxError::Structure("no officeDocument relationship".into()))?
            .target
            .clone();
        // The root rels target is relative to the package root.
        let workbook_part = resolve_target("", &wb_target);

        // 2. Workbook part + its rels.
        let workbook_bytes = container
            .part(&workbook_part)
            .ok_or_else(|| XlsxError::Structure(format!("missing workbook {workbook_part}")))?
            .bytes()
            .to_vec();
        let parsed_wb = parts::workbook::parse(&workbook_bytes)?;

        let wb_rels_part = rels_part_name(&workbook_part);
        let wb_rels = match container.part(&wb_rels_part) {
            Some(p) => parse_rels(p.bytes())?,
            None => Relationships::default(),
        };
        let wb_base = part_dir(&workbook_part);

        // 3. sharedStrings + styles (resolved through the workbook rels).
        let shared_part = wb_rels
            .by_type_suffix(REL_SHARED_STRINGS)
            .map(|r| resolve_target(wb_base, &r.target));
        let styles_part = wb_rels
            .by_type_suffix(REL_STYLES)
            .map(|r| resolve_target(wb_base, &r.target));
        // The cell metadata: which `cm=` values mark a dynamic-array formula.
        // A part that does not parse marks none (it still round-trips).
        let metadata_part = wb_rels
            .by_type_suffix(parts::metadata::REL_SHEET_METADATA)
            .map(|r| resolve_target(wb_base, &r.target))
            .filter(|name| container.part(name).is_some());
        let dynamic_meta = metadata_part
            .as_ref()
            .and_then(|name| container.part(name))
            .and_then(|p| parts::metadata::parse(p.bytes()).ok())
            .unwrap_or_default();

        // Shared strings with formatted runs (W2.2): what a rich-text cell
        // renders; an unreadable part degrades to plain text.
        let rich_strings = shared_part
            .as_ref()
            .and_then(|name| container.part(name))
            .and_then(|p| parts::shared_strings::rich_strings(p.bytes()).ok())
            .unwrap_or_default();
        let mut rich_cells: BTreeMap<(SheetId, u32, u32), Vec<sheet_core::RichRunVisual>> =
            BTreeMap::new();
        let shared_strings = match &shared_part {
            Some(name) => match container.part(name) {
                Some(p) => parts::shared_strings::parse(p.bytes())?,
                None => Vec::new(),
            },
            None => Vec::new(),
        };

        let mut model = SheetModel::new();
        model.calc.date_system = parsed_wb.date_system;
        // Wave 4: the file's iterative-calculation knobs are honoured.
        if let Some(cp) = &parsed_wb.calc_pr {
            cp.apply(&mut model.calc);
        }
        model.names = parsed_wb.names;

        // Intern shared strings into the model interner (the cells already
        // carry the resolved text; this keeps the interner populated for the
        // consumer).
        for s in &shared_strings {
            model.strings.intern(s.clone());
        }

        // styles: build the cellXfs index -> StyleId table, the visual style
        // model (M1 style-map track) keyed by the resolved StyleId, the
        // differential-format `<dxfs>` table (M2 conditional-formatting track),
        // AND the workbook display locale derived from a custom numFmt's
        // `[$…-LCID]` token (M3 localization track, ruling
        // `sheet.format.locale.locale-from-workbook`).
        let chart_theme = wb_rels
            .by_type_suffix("/theme")
            .map(|r| resolve_target(wb_base, &r.target))
            .and_then(|t| container.part(&t))
            .and_then(|t| parts::theme::ThemePalette::parse(t.bytes()).ok())
            .map(|t| t.drawing_order());
        let (xf_to_style, visual_styles, dxfs, dxf_models, workbook_locale) = match &styles_part {
            Some(name) => match container.part(name) {
                Some(p) => {
                    // The theme part's scheme resolves `theme="N"` colours
                    // for the page lowering (round 2; get_style already did).
                    let theme = wb_rels
                        .by_type_suffix("/theme")
                        .map(|r| resolve_target(wb_base, &r.target))
                        .and_then(|t| container.part(&t))
                        .and_then(|t| parts::theme::ThemePalette::parse(t.bytes()).ok());
                    let colors = parts::styles::ColorContext::new(p.bytes(), theme);
                    let parsed =
                        parts::styles::parse_with_colors(p.bytes(), &mut model.styles, &colors)?;
                    (
                        parsed.xf_to_style,
                        parsed.visual,
                        parsed.dxfs,
                        parsed.dxf_models,
                        parsed.workbook_locale,
                    )
                }
                None => (
                    Vec::new(),
                    parts::styles::VisualStyles::default(),
                    Vec::new(),
                    Vec::new(),
                    None,
                ),
            },
            None => (
                Vec::new(),
                parts::styles::VisualStyles::default(),
                Vec::new(),
                Vec::new(),
                None,
            ),
        };

        // Set the document locale from the derived workbook hint. HONEST
        // FALLBACK: OOXML has no document-locale element, so when no custom
        // numFmt carries a `[$…-LCID]` token we keep the default Locale::EnUs —
        // the locale is then expected to be set via the model/host, NOT
        // auto-detected (the format-code token still localizes per-cell). A
        // non-en hint sets the whole workbook's display locale.
        if let Some(loc) = workbook_locale {
            model.calc.locale = loc;
        }

        // 4. Each worksheet, in workbook (tab) order.
        let mut bindings = Vec::with_capacity(parsed_wb.sheets.len());
        let mut formula_texts: BTreeMap<(SheetId, u32, u32), String> = BTreeMap::new();
        let mut worksheet_parts: Vec<String> = Vec::new();
        let mut conditional_formats: BTreeMap<
            SheetId,
            parts::conditional_format::SheetConditionalFormats,
        > = BTreeMap::new();
        let mut cf_models: BTreeMap<SheetId, sheet_core::condfmt::SheetCf> = BTreeMap::new();
        let mut freeze_panes: BTreeMap<SheetId, parts::freeze::FreezePanes> = BTreeMap::new();
        let mut data_tables: BTreeMap<SheetId, Vec<parts::worksheet::DataTableDef>> =
            BTreeMap::new();
        let mut data_validations: BTreeMap<SheetId, parts::data_validation::SheetDataValidations> =
            BTreeMap::new();
        let mut comments: BTreeMap<SheetId, parts::comments::SheetComments> = BTreeMap::new();

        let mut chartsheets: std::collections::BTreeSet<SheetId> = Default::default();
        for sref in &parsed_wb.sheets {
            let is_chartsheet = wb_rels
                .by_id(&sref.rid)
                .is_some_and(|r| r.is_type(REL_CHARTSHEET));
            let target = wb_rels.target_of(&sref.rid).ok_or_else(|| {
                XlsxError::Structure(format!(
                    "sheet {} has dangling r:id {}",
                    sref.name, sref.rid
                ))
            })?;
            let ws_part = resolve_target(wb_base, target);
            let ws_bytes = container
                .part(&ws_part)
                .ok_or_else(|| XlsxError::Structure(format!("missing worksheet {ws_part}")))?
                .bytes()
                .to_vec();
            let parsed_ws = parts::worksheet::parse(&ws_bytes, &shared_strings)?;

            let sid = model.add_sheet(sref.name.as_str());
            if is_chartsheet {
                chartsheets.insert(sid);
            }
            {
                let ws = model.sheet_mut(sid).expect("just added");
                ws.merges = parsed_ws.merges;
                ws.col_widths = parsed_ws.col_widths;
                ws.row_heights = parsed_ws.row_heights;
                ws.hidden_rows = parsed_ws.hidden_rows;
                ws.row_meta = parsed_ws.row_meta;
                ws.col_meta = parsed_ws.col_meta;
                ws.state = sref.state;
                if !parsed_ws.data_tables.is_empty() {
                    data_tables.insert(sid, parsed_ws.data_tables.clone());
                }
                let format = parsed_ws
                    .captured
                    .before()
                    .find(|c| write::captured_local(&c.bytes) == "sheetFormatPr")
                    .and_then(|c| xtree::XNode::parse(&c.bytes).ok());
                if let Some(f) = format {
                    let width = f.attr("defaultColWidth").and_then(|w| w.parse().ok());
                    ws.default_col_width =
                        width.filter(|w| (0.0..=sheet_core::width::MAX_COL_WIDTH).contains(w));
                    let base = f.attr("baseColWidth").and_then(|w| w.parse().ok());
                    ws.base_col_width = base.filter(|b| *b <= 255);
                }
                // The sheet-level `<autoFilter>` is a captured (verbatim)
                // worksheet child; read its criteria into the model too.
                ws.filters = parsed_ws
                    .captured
                    .before()
                    .chain(parsed_ws.captured.after())
                    .filter_map(|c| parts::autofilter::parse(&c.bytes, sid))
                    .take(1)
                    .collect();
            }

            // Cells. Resolve style index -> StyleId; stash formula text in
            // formula_texts (NOT a model FormulaId — the consumer parses it).
            let mut cells = BTreeMap::new();
            let mut array_formulas = BTreeMap::new();
            let mut dynamic_arrays = std::collections::BTreeSet::new();
            for pc in parsed_ws.cells {
                if let Some(area) = pc.array_area {
                    array_formulas.insert((pc.row, pc.col), area);
                    // An array formula whose cell metadata marks it dynamic
                    // is Excel's spilled formula, not a CSE one.
                    if pc.cm.is_some_and(|cm| dynamic_meta.dynamic.contains(&cm)) {
                        dynamic_arrays.insert((pc.row, pc.col));
                    }
                }
                let style = xf_to_style
                    .get(pc.style_index as usize)
                    .copied()
                    .unwrap_or(StyleId(0));
                if let Some(ftext) = pc.formula {
                    formula_texts.insert((sid, pc.row, pc.col), ftext);
                }
                let shared = || rich_strings.get(&pc.shared_index?);
                if let Some(rich) = pc.rich.as_ref().or_else(shared) {
                    rich_cells.insert(
                        (sid, pc.row, pc.col),
                        parts::style_model::rich_runs_visual(rich),
                    );
                }
                cells.insert(
                    (pc.row, pc.col),
                    Cell {
                        value: pc.value,
                        // No FormulaId yet — the consumer interns parsed ASTs.
                        formula: None,
                        style,
                    },
                );
            }
            let ws = model.sheet_mut(sid).expect("just added");
            ws.cells = cells;
            ws.array_formulas = array_formulas;
            ws.dynamic_arrays = dynamic_arrays;

            // Structured tables (ListObjects, spec §6.4 / ECMA-376 §18.5): a
            // worksheet references its table parts through its OWN `.rels`
            // (`<tableParts>` in the sheet xml lists the r:ids; the relationships
            // resolve to `xl/tables/tableN.xml`). We parse each into the model so
            // structured refs resolve; the table PARTS stay opaque (never
            // promoted), so they re-emit byte-identical (preservation invariant,
            // spec §10.2 — understood now, not rewritten).
            let ws_rels_part = rels_part_name(&ws_part);
            if let Some(ws_rels_bytes) = container.part(&ws_rels_part).map(|p| p.bytes().to_vec()) {
                let ws_rels = parse_rels(&ws_rels_bytes)?;
                let ws_base = part_dir(&ws_part);
                let mut tables = Vec::new();
                for rel in ws_rels.all_of_type(REL_TABLE) {
                    let table_part = resolve_target(ws_base, &rel.target);
                    if let Some(table_bytes) =
                        container.part(&table_part).map(|p| p.bytes().to_vec())
                    {
                        // A malformed table part is skipped (preservation-safe:
                        // its bytes still round-trip); the model just omits it.
                        if let Ok(table) = parts::tables::parse(&table_bytes, sid) {
                            tables.push(table);
                            // The table's own `<autoFilter>` criteria.
                            if let Some(f) = parts::autofilter::parse(&table_bytes, sid) {
                                model.sheet_mut(sid).expect("just added").filters.push(f);
                            }
                        }
                    }
                }
                model.sheet_mut(sid).expect("just added").tables = tables;

                // Cell comments / notes (preserve-first, spec §10.2): the
                // worksheet references its comments part through its OWN `.rels`
                // (`relationships/comments` → `xl/commentsN.xml`). ADDITIVE +
                // READ-ONLY parse for the grid indicator + the panel; the
                // commentsN.xml part (+ its companion VML) stay OPAQUE (never
                // promoted), so they re-emit byte-identical. The FIRST comments
                // rel wins (a worksheet has one comments part).
                if let Some(rel) = ws_rels.by_type_suffix(REL_COMMENTS) {
                    let comments_part = resolve_target(ws_base, &rel.target);
                    if let Some(comments_bytes) =
                        container.part(&comments_part).map(|p| p.bytes().to_vec())
                    {
                        // A malformed comments part is skipped (preservation-
                        // safe: its bytes still round-trip).
                        if let Ok(parsed) = parts::comments::parse(&comments_bytes) {
                            if !parsed.is_empty() {
                                comments.insert(sid, parsed);
                            }
                        }
                    }
                }
            }

            // Conditional formatting (M2 track, spec §10.4): the
            // `<conditionalFormatting>` children of <worksheet> were captured
            // verbatim (AfterSheetData) for the preservation invariant — we
            // ADDITIONALLY parse them into the read-only cf model for lowering.
            // The captured bytes are untouched (round-trip stays byte-identical).
            let cf = parts::conditional_format::parse_all(
                parsed_ws.captured.after().map(|c| c.bytes.as_slice()),
            )?;
            if !cf.is_empty() {
                conditional_formats.insert(sid, cf);
            }
            // The full model (W2.4): every rule kind and the x14 extension.
            let full = parts::cf_model::parse_sheet(
                parsed_ws.captured.after().map(|c| c.bytes.as_slice()),
                &dxf_models,
            );
            if !full.is_empty() {
                cf_models.insert(sid, full);
            }

            // Freeze panes (spec §8.1): the `<sheetViews><pane>` split sits in
            // the worksheet's BEFORE-sheetData captures (an unmodeled
            // `<sheetViews>` child). ADDITIVE parse — the captured bytes are
            // untouched (the view still round-trips byte-identical).
            if let Some(fp) =
                parts::freeze::parse_all(parsed_ws.captured.before().map(|c| c.bytes.as_slice()))?
            {
                freeze_panes.insert(sid, fp);
            }

            // Data validations (spec §1.1/§11/T∞ — PRESERVE-ONLY, never
            // enforced/rendered): the `<dataValidations>` sits in the AFTER-
            // sheetData captures. ADDITIVE + READ-ONLY parse into the inventory
            // (the captured bytes are untouched — the rules round-trip
            // byte-identical). This is for preservation transparency only.
            let dv = parts::data_validation::parse_all(
                parsed_ws.captured.after().map(|c| c.bytes.as_slice()),
            )?;
            if !dv.is_empty() {
                data_validations.insert(sid, dv);
            }

            worksheet_parts.push(ws_part.clone());
            bindings.push(SheetBinding {
                edits: Vec::new(),
                sheet_id: sid,
                part_name: ws_part,
                captured: parsed_ws.captured,
                data_tables: parsed_ws.data_tables.iter().map(|d| d.range).collect(),
            });
        }

        // 4.5. Charts (M2 charts track, spec §8.4). For each worksheet, follow
        // its `.rels`' `/drawing` rel to the drawing part, then the drawing
        // `.rels`' `/chart` rel(s) to each `xl/charts/chartN.xml`, and parse it
        // into the frozen `sheet_chart::ChartModel`. ADDITIVE + READ-ONLY: the
        // chart + drawing parts stay OPAQUE (never promoted), so they re-emit
        // byte-identical on round-trip (the `<drawing>` element on the
        // worksheet is itself a captured unknown child). The resolver maps
        // `c:f` sheet names to model ids; the full model has all sheets now.
        let mut found: Vec<(ParsedChart, chart_write::Recorded)> = Vec::new();
        let mut sparklines: BTreeMap<SheetId, Vec<sheet_chart::SparklineGroup>> = BTreeMap::new();
        {
            let resolver = ModelSheetResolver { model: &model };
            // Sparklines: the `x14:sparklineGroups` of each worksheet's
            // captured `<extLst>` (read-only; the bytes round-trip as captured).
            for b in &bindings {
                let groups = parts::sparkline::parse_all(
                    b.captured.after().map(|c| c.bytes.as_slice()),
                    b.sheet_id,
                    &resolver,
                );
                if !groups.is_empty() {
                    sparklines.insert(b.sheet_id, groups);
                }
            }
            // Snapshot (sheet_id, part_name) so we don't borrow `bindings`
            // while reading the container.
            let ws_for_charts: Vec<(SheetId, String)> = bindings
                .iter()
                .map(|b| (b.sheet_id, b.part_name.clone()))
                .collect();
            for (host_sheet, ws_part) in ws_for_charts {
                let ws_rels_part = rels_part_name(&ws_part);
                let Some(ws_rels_bytes) = container.part(&ws_rels_part).map(|p| p.bytes().to_vec())
                else {
                    continue;
                };
                let ws_rels = parse_rels(&ws_rels_bytes)?;
                let ws_base = part_dir(&ws_part);
                for drawing_rel in ws_rels.all_of_type(REL_DRAWING) {
                    let drawing_part = resolve_target(ws_base, &drawing_rel.target);
                    let drawing_rels_part = rels_part_name(&drawing_part);
                    let Some(dr_bytes) = container
                        .part(&drawing_rels_part)
                        .map(|p| p.bytes().to_vec())
                    else {
                        continue;
                    };
                    let dr_rels = parse_rels(&dr_bytes)?;
                    let dr_base = part_dir(&drawing_part);
                    // Classic charts and chartEx parts, in the drawing's
                    // relationship order.
                    for chart_rel in dr_rels
                        .items
                        .iter()
                        .filter(|r| r.is_type(REL_CHART) || r.is_type(REL_CHART_EX))
                    {
                        let chart_part = resolve_target(dr_base, &chart_rel.target);
                        if let Some(chart_bytes) =
                            container.part(&chart_part).map(|p| p.bytes().to_vec())
                        {
                            // A malformed chart part is skipped (preservation-
                            // safe: its bytes still round-trip).
                            if let Ok(mut parsed) =
                                parts::chart::parse(&chart_bytes, host_sheet, &resolver)
                            {
                                parsed.part = Some(chart_part.clone());
                                parsed.drawing = Some(drawing_part.clone());
                                parsed.rel_id = Some(chart_rel.id.clone());
                                parsed.chartsheet = chartsheets.contains(&host_sheet);
                                let index = chart_write::recorded_index(&chart_bytes);
                                found.push((parsed, index));
                            }
                        }
                    }
                }
            }
        }

        // A chart Paged wrote records its session index; the charts keep
        // their handles across a save and reload (ADR 519).
        let charts = chart_write::order_by_recorded_index(found);

        // 4.6. External-link CACHED values (M3 external-link reads, spec §13;
        // the no-network ruling §1.1). The workbook's `<externalReferences>`
        // r:ids (in order — the `[n]` external-book index) resolve through the
        // workbook `.rels` to each `xl/externalLinks/externalLinkN.xml` part,
        // whose CACHED last-known cell values we parse into the read-only
        // side-table. CACHED-ONLY by construction: we read ONLY these inline
        // cache bytes — the referenced source workbook (named in the part's
        // `<externalBook>`/`.rels` Target) is NEVER opened; no network, no
        // file access. The externalLink PARTS stay OPAQUE (never promoted), so
        // they re-emit byte-identical on round-trip (preservation invariant,
        // spec §10.2) — the same discipline as the chart/table parts.
        let mut external_links = parts::external_link::ExternalLinks::default();
        for rid in &parsed_wb.external_refs {
            // Resolve the r:id through the workbook rels; only `/externalLink`
            // targets are external-link parts (defensive — the index position
            // is what a formula's `[n]` names, so we push a book per ref).
            let book = wb_rels
                .target_of(rid)
                .map(|t| resolve_target(wb_base, t))
                .filter(|_| {
                    wb_rels
                        .items
                        .iter()
                        .any(|r| r.id == *rid && r.is_type(REL_EXTERNAL_LINK))
                })
                .and_then(|part| container.part(&part).map(|p| p.bytes().to_vec()))
                // A malformed external-link part is skipped (preservation-safe:
                // its bytes still round-trip); the slot becomes an empty book so
                // the `[n]` index stays aligned with the workbook order.
                .and_then(|bytes| parts::external_link::parse(&bytes).ok())
                .unwrap_or_default();
            external_links.books.push(book);
        }

        // 5. Promote the understood parts so the writer can distinguish
        // lazy-verbatim from re-encode.
        container.promote(&workbook_part, ModeledKind::Workbook);
        container.promote(&wb_rels_part, ModeledKind::WorkbookRels);
        if let Some(name) = &shared_part {
            container.promote(name, ModeledKind::SharedStrings);
        }
        if let Some(name) = &styles_part {
            container.promote(name, ModeledKind::Styles);
        }
        for name in &worksheet_parts {
            container.promote(name, ModeledKind::Worksheet);
        }

        let loaded_calc = model.calc;
        let properties = paged_ooxml::docprops::read(
            container.part("docProps/core.xml").map(|p| p.bytes()),
            container.part("docProps/app.xml").map(|p| p.bytes()),
        );
        Ok(XlsxDocument {
            model,
            properties,
            formula_texts,
            visual_styles: visual_styles.with_rich(rich_cells),
            dxfs,
            dxf_models,
            cf_models,
            conditional_formats,
            charts,
            chartsheets,
            sparklines,
            chart_theme,
            chart_style: parts::chart_style::parse(&workbook_bytes),
            external_links,
            freeze_panes,
            data_validations,
            data_tables,
            comments,
            shared_strings,
            shared_part,
            container,
            bindings,
            workbook_part,
            wb_rels_part,
            loaded_calc,
            styles_part,
            metadata_part,
            dynamic_cm: dynamic_meta.writable,
        })
    }

    /// Serialize back to XLSX bytes. Untouched parts re-emit verbatim
    /// (per-part byte identity); `calcChain.xml` is always dropped; dirty
    /// worksheets re-encode from the model.
    pub fn save(&self) -> Result<Vec<u8>, XlsxError> {
        self.save_model(&self.model)
    }

    /// [`save`](Self::save) against a model held elsewhere — the session
    /// keeps its model inside the calc engine, and lending it here saves
    /// without moving it out (and without rebuilding the engine after).
    /// `model` must be this document's model (the one `open` parsed, edited
    /// in place); the container, bindings and formula texts come from `self`.
    pub fn save_model(&self, model: &SheetModel) -> Result<Vec<u8>, XlsxError> {
        let anchors = dynamic_array_anchors(model, &BTreeMap::new());
        self.save_with(model, &anchors)
    }

    /// [`save_model`](Self::save_model) for a consumer whose engine SPILLS:
    /// `spills` maps every spilling formula's anchor `(sheet, row, col)` to
    /// the area it currently fills, `(rows, cols)` — `(1, 1)` for a blocked
    /// or one-cell spill. A re-encoded sheet writes each such anchor the way
    /// Excel writes a dynamic array — an array formula over the area whose
    /// `cm=` names the dynamic-array cell metadata — and the other cells of
    /// the area as plain cached values. Without that marker the reloaded
    /// cached values would be ordinary cells in the spill's way (`#SPILL!`).
    ///
    /// The first such save of a package without the marker adds it: the
    /// metadata part (with its relationship and content type), or one record
    /// spliced into the existing part. A save that re-encodes no sheet with
    /// a dynamic array changes nothing (the zero-edit round trip stays
    /// byte-identical).
    pub fn save_model_with_spills(
        &mut self,
        model: &SheetModel,
        spills: &BTreeMap<(SheetId, u32, u32), (u32, u32)>,
    ) -> Result<Vec<u8>, XlsxError> {
        let anchors = dynamic_array_anchors(model, spills);
        if self.dynamic_cm.is_none() && anchors.keys().any(|&(s, _, _)| self.sheet_dirty(s)) {
            // A metadata part that cannot take the record leaves the anchors
            // as plain array formulas (they still reload filled, not blocked).
            let _ = self.add_dynamic_array_metadata();
        }
        self.save_with(model, &anchors)
    }

    fn save_with(
        &self,
        model: &SheetModel,
        anchors: &BTreeMap<(SheetId, u32, u32), (u32, u32)>,
    ) -> Result<Vec<u8>, XlsxError> {
        // Wave 4: a changed `<calcPr>` (iterative calculation toggled) is the
        // one workbook-part edit decided at save time; it rides as a byte
        // splice of that element, the rest of the part stays verbatim.
        let mut overrides: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        if let Some(wb) = self.calc_pr_override(model)? {
            overrides.insert(self.workbook_part.clone(), wb);
        }
        write::save(
            &self.container,
            model,
            &self.bindings,
            &self.formula_texts,
            &overrides,
            &write::DynamicArrays {
                cm: self.dynamic_cm,
                anchors,
            },
            &self.shared_strings,
        )
    }

    /// Whether `sheet`'s part re-encodes on the next save.
    fn sheet_dirty(&self, sheet: SheetId) -> bool {
        self.bindings
            .iter()
            .find(|b| b.sheet_id == sheet)
            .and_then(|b| self.container.part(&b.part_name))
            .is_some_and(|p| matches!(p, PartEntry::Modeled { dirty: true, .. }))
    }

    /// Give the package a dynamic-array cell-metadata record and remember its
    /// `cm=` value: splice one into the metadata part, or add the part.
    fn add_dynamic_array_metadata(&mut self) -> Result<(), XlsxError> {
        if let Some(name) = self.metadata_part.clone() {
            let bytes = self
                .part_bytes(&name)
                .ok_or_else(|| XlsxError::Structure(format!("missing {name}")))?;
            let (out, cm) = parts::metadata::with_dynamic_array_record(&bytes)?;
            if out != bytes {
                self.set_part_bytes(&name, out);
            }
            self.dynamic_cm = Some(cm);
            return Ok(());
        }
        let wb_dir = rels::part_dir(&self.workbook_part);
        let mut n = 1;
        let (part, target) = loop {
            let target = if n == 1 {
                "metadata.xml".to_string()
            } else {
                format!("metadata{n}.xml")
            };
            let part = resolve_target(wb_dir, &target);
            if self.container.part(&part).is_none() {
                break (part, target);
            }
            n += 1;
        };
        self.add_workbook_rel(parts::metadata::REL_TYPE_SHEET_METADATA, &target)?;
        self.add_override(&part, parts::metadata::CT_SHEET_METADATA)?;
        self.container.parts.push(PartEntry::Opaque {
            name: part.clone(),
            bytes: parts::metadata::NEW_PART.as_bytes().to_vec(),
        });
        self.container.dirty = true;
        self.metadata_part = Some(part);
        self.dynamic_cm = Some(1);
        Ok(())
    }

    /// Mark a worksheet's content as modified, so its part re-encodes from
    /// the model on the next [`save`](Self::save) (otherwise lazy-verbatim
    /// re-emits its original bytes).
    pub fn mark_sheet_dirty(&mut self, sheet: SheetId) {
        let Some(binding) = self.bindings.iter().find(|b| b.sheet_id == sheet) else {
            return;
        };
        let part_name = binding.part_name.clone();
        if let Some(PartEntry::Modeled { dirty, .. }) = self.container.part_mut(&part_name) {
            *dirty = true;
        }
        self.container.dirty = true;
    }

    /// Set the workbook's document chart style (sheet ADR 525): the paged
    /// extension of `workbook.xml` is spliced in place (taken out for an
    /// empty style), every other byte of the part kept. Setting the style it
    /// already has changes nothing.
    pub fn set_chart_style(
        &mut self,
        style: sheet_chart::style::ChartStyle,
    ) -> Result<(), XlsxError> {
        if style == self.chart_style {
            return Ok(());
        }
        let wb = self.workbook_bytes()?;
        let out = parts::chart_style::splice_into(&wb, &style)?;
        let part = self.workbook_part.clone();
        self.set_part_bytes(&part, out);
        self.chart_style = style;
        // Every chart shows the default where it does not override it, so
        // each is written again with the colours it now draws.
        for c in self.charts.iter_mut() {
            c.dirty = true;
        }
        Ok(())
    }

    /// True if any sheet has been marked dirty (a re-encode is pending).
    pub fn is_dirty(&self) -> bool {
        self.container.dirty
            || self
                .container
                .parts
                .iter()
                .any(|p| matches!(p, PartEntry::Modeled { dirty: true, .. }))
    }

    /// The conditional-format model for a sheet, lowered into the
    /// `sheet-lower` mirror the lowering consumes (dxf overrides resolved
    /// against the workbook `<dxfs>` table) — the cf analogue of
    /// [`visual_styles`](Self::visual_styles). An empty
    /// [`sheet_lower::SheetCondFmt`] for a sheet without conditional
    /// formatting, so a caller can always pass the result to
    /// `sheet_lower::lower_range_condfmt` (it reproduces the styled path when
    /// empty). M2 conditional-formatting track, spec §10.4.
    pub fn lowered_conditional_formats(&self, sheet: SheetId) -> sheet_lower::SheetCondFmt {
        let mut cf = match self.conditional_formats.get(&sheet) {
            Some(cf) => cf.to_lower(&self.dxfs),
            None => sheet_lower::SheetCondFmt::default(),
        };
        // The tables' styles paint under the cells (sheet ADR 517).
        cf.tables = self.table_bands(sheet);
        cf
    }

    /// The frozen-pane split of a sheet (spec §8.1), or the default `(0, 0)`
    /// no-freeze when the sheet carries none. Read-only derived state from the
    /// worksheet's captured `<sheetViews><pane>` (the bytes round-trip
    /// byte-identical); the grid surface renders the split.
    pub fn freeze_panes_of(&self, sheet: SheetId) -> parts::freeze::FreezePanes {
        self.freeze_panes.get(&sheet).copied().unwrap_or_default()
    }

    /// The data-validation INVENTORY of a sheet (spec §1.1/§11/T∞ — PRESERVE-
    /// ONLY, never enforced or rendered). Read-only derived state from the
    /// worksheet's captured `<dataValidations>` (the bytes round-trip byte-
    /// identical); `None` for a sheet with no validations. Exposed so a panel
    /// can SHOW that the workbook carries preserved-but-unenforced validations —
    /// never to interpret or block edits.
    pub fn data_validations_of(
        &self,
        sheet: SheetId,
    ) -> Option<&parts::data_validation::SheetDataValidations> {
        self.data_validations.get(&sheet)
    }

    /// The cell comments / notes of a sheet (preserve-first; spec §10.2), or
    /// `None` for a sheet with no comments part. Read-only display state from
    /// the worksheet's opaque `xl/commentsN.xml` (the part round-trips byte-
    /// identical); the grid shows an indicator + the panel lists the text.
    pub fn comments_of(&self, sheet: SheetId) -> Option<&parts::comments::SheetComments> {
        self.comments.get(&sheet)
    }

    /// Shared string `index` with its rich-text runs (W1.4), or `None`.
    pub fn shared_rich_text(
        &self,
        index: usize,
    ) -> Result<Option<parts::shared_strings::RichText>, XlsxError> {
        match self.shared_part.as_deref().and_then(|p| self.part_bytes(p)) {
            Some(xml) => parts::shared_strings::rich_text_at(&xml, index),
            None => Ok(None),
        }
    }

    /// Append a (rich) string to the shared-string table and return its
    /// index: every existing index keeps its meaning (never renumbered). A
    /// package without the part gets one, with its relationship and content
    /// type. A cell written as `t="s"` with this index shows the runs.
    pub fn append_shared_string(
        &mut self,
        text: &parts::shared_strings::RichText,
    ) -> Result<u32, XlsxError> {
        let part = match self.shared_part.clone() {
            Some(p) => p,
            None => {
                let part = resolve_target(rels::part_dir(&self.workbook_part), "sharedStrings.xml");
                self.add_workbook_rel(
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings",
                    "sharedStrings.xml",
                )?;
                self.add_override(
                    &part,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
                )?;
                self.container.parts.push(PartEntry::Opaque {
                    name: part.clone(),
                    bytes: br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"></sst>"#
                        .to_vec(),
                });
                self.container.dirty = true;
                self.shared_part = Some(part.clone());
                part
            }
        };
        let xml = self
            .part_bytes(&part)
            .ok_or_else(|| XlsxError::Structure(format!("missing {part}")))?;
        let (out, index) = parts::shared_strings::append_si(&xml, text)?;
        self.set_part_bytes(&part, out);
        // Keep the positional table in step (padding if the part held more
        // entries than were read).
        while self.shared_strings.len() < index {
            self.shared_strings
                .push(compact_str::CompactString::default());
        }
        self.shared_strings.push(text.text().into());
        Ok(index as u32)
    }

    /// The worksheet part name bound to a model sheet (test/consumer helper).
    pub fn part_name_of(&self, sheet: SheetId) -> Option<&str> {
        self.bindings
            .iter()
            .find(|b| b.sheet_id == sheet)
            .map(|b| b.part_name.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::value::CellValue;

    /// A tiny hand-authored package: minimal but structurally complete.
    fn minimal_xlsx() -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let cursor = std::io::Cursor::new(&mut buf);
            let mut zip = zip::ZipWriter::new(cursor);
            let opts = crate::write::part_options();
            let add = |zip: &mut zip::ZipWriter<_>, name: &str, body: &str| {
                use std::io::Write;
                zip.start_file(name, opts).unwrap();
                zip.write_all(body.as_bytes()).unwrap();
            };
            const PART: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml";
            let mut types = paged_ooxml::content_types::ContentTypes::new();
            types.add_default(
                "rels",
                "application/vnd.openxmlformats-package.relationships+xml",
            );
            types.add_default("xml", "application/xml");
            types.add_override("/xl/workbook.xml", &format!("{PART}.sheet.main+xml"));
            types.add_override(
                "/xl/worksheets/sheet1.xml",
                &format!("{PART}.worksheet+xml"),
            );
            add(&mut zip, "[Content_Types].xml", &types.render());
            add(
                &mut zip,
                "_rels/.rels",
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
            );
            add(
                &mut zip,
                "xl/workbook.xml",
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
            );
            add(
                &mut zip,
                "xl/_rels/workbook.xml.rels",
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
            );
            add(
                &mut zip,
                "xl/worksheets/sheet1.xml",
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="n"><v>42</v></c><c r="B1" t="inlineStr"><is><t>hi</t></is></c></row></sheetData></worksheet>"#,
            );
            zip.finish().unwrap();
        }
        buf
    }

    #[test]
    fn open_parses_model() {
        let doc = XlsxDocument::open(&minimal_xlsx()).unwrap();
        assert_eq!(doc.model.sheets.len(), 1);
        let ws = doc.model.sheet(0).unwrap();
        assert_eq!(ws.cell(0, 0).unwrap().value, CellValue::Number(42.0));
        assert_eq!(ws.cell(0, 1).unwrap().value, CellValue::Text("hi".into()));
        assert!(!doc.is_dirty());
        assert_eq!(doc.part_name_of(0), Some("xl/worksheets/sheet1.xml"));
    }

    #[test]
    fn save_zero_edit_reparses_equal() {
        let doc = XlsxDocument::open(&minimal_xlsx()).unwrap();
        let out = doc.save().unwrap();
        let doc2 = XlsxDocument::open(&out).unwrap();
        let a = doc.model.sheet(0).unwrap();
        let b = doc2.model.sheet(0).unwrap();
        assert_eq!(a.cell(0, 0).unwrap().value, b.cell(0, 0).unwrap().value);
        assert_eq!(a.cell(0, 1).unwrap().value, b.cell(0, 1).unwrap().value);
    }

    #[test]
    fn mark_dirty_flips_state_and_reencodes() {
        let mut doc = XlsxDocument::open(&minimal_xlsx()).unwrap();
        assert!(!doc.is_dirty());
        doc.mark_sheet_dirty(0);
        assert!(doc.is_dirty());
        // A dirty re-encode still re-parses to the same model.
        let out = doc.save().unwrap();
        let doc2 = XlsxDocument::open(&out).unwrap();
        assert_eq!(
            doc2.model.sheet(0).unwrap().cell(0, 0).unwrap().value,
            CellValue::Number(42.0)
        );
        assert_eq!(
            doc2.model.sheet(0).unwrap().cell(0, 1).unwrap().value,
            CellValue::Text("hi".into())
        );
    }
}
