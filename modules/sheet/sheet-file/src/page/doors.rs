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

//! The page modules as a caller outside Rust uses them: a request and an
//! answer, both JSON. The caller holds what this module reads (measured
//! texts, the document's ids, where a frame stands) and applies the
//! operations it answers with.

use paged_mutate::operation::SwatchSpec;
use paged_mutate::{PropertyPath, Value};
use paged_wire::{ElementId, Mutation, PageId};
use serde::{Deserialize, Serialize};
use sheet_chart::{ChartGeometry, Primitive};
use sheet_lower::LoweredStyle;

use super::art::{losses, marked_items, Place};
use super::binding::{next_workbook, Binding, Bounds, Print, Sizing, TableRecord, View};
use super::cell_text::character_format;
use super::chart::{draw_chart, labels};
use super::content::PageContent;
use super::edits::{Outcome, Standing, TableNow};
use super::layout::{chart_box, flow_box, follow, table_box, PageBox, CHART_SIZE_PT};
use super::measure::{column_texts, Sizes, TextMetrics, TextToMeasure};
use super::orientation::needs_styles;
use super::palette::{workbook_palette, Colors, Facet, PaletteEntry};
use super::place::{
    paginate, place, stack, stamp, table_record, Batch, ChainRequest, Known, NewTable, PlacedTable,
    ShownTable,
};
use super::shapes::{placed_shapes, preset_write, PresetWrite, Stamp, StampedItem};

/// A binding's sheet, range and look; the rest is this module's to write.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shown {
    sheet: String,
    range: String,
    #[serde(default)]
    content_version: u64,
    #[serde(default)]
    view: Option<View>,
    #[serde(default)]
    print: Option<Print>,
    #[serde(default)]
    sizing: Sizing,
}

impl Shown {
    /// The binding of what shows this of the document's workbook `workbook`.
    fn of(self, workbook: Option<u32>) -> Binding {
        let s = self;
        let plain = Binding::new(&s.sheet, &s.range, s.content_version);
        Binding {
            workbook,
            view: s.view.unwrap_or_else(|| plain.view.clone()),
            print: s.print.unwrap_or_default(),
            sizing: s.sizing,
            ..plain
        }
    }
}

type Metrics = Vec<Option<TextMetrics>>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewTableArg {
    content: PageContent,
    binding: Shown,
    sheet: u16,
    page_id: PageId,
    #[serde(default)]
    page_origin: (f64, f64),
    bounds: Bounds,
    #[serde(default)]
    fit_height: bool,
    metrics: Metrics,
}

/// A frame where the document has it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrameArg {
    page_id: PageId,
    #[serde(default)]
    page_origin: (f64, f64),
    bounds: Bounds,
    #[serde(default)]
    item_transform: Option<[f64; 6]>,
}

#[derive(Debug, Deserialize)]
struct ShownContent {
    content: PageContent,
    widths: Vec<f64>,
}

/// What a table shows, and what the document made of it: read off the page
/// (`now`), or as the caller knows it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StandingArg {
    /// What the workbook last wrote; none when it is not known.
    #[serde(default)]
    shown: Option<ShownContent>,
    #[serde(default)]
    now: Option<TableNow>,
    /// The rows of the document's own header band, where nothing changed
    /// since they were counted.
    #[serde(default)]
    header_rows: usize,
}

impl From<StandingArg> for Standing {
    fn from(s: StandingArg) -> Self {
        let wrote = s.shown.map(|s| (s.content, s.widths));
        match &s.now {
            Some(now) => Standing::new(wrote, now),
            None => Standing {
                wrote,
                header_rows: s.header_rows,
                ..Standing::default()
            },
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlacedArg {
    frame_id: String,
    story_id: String,
    table_id: String,
    sheet: u16,
    #[serde(flatten)]
    stands: StandingArg,
    #[serde(default)]
    at: Option<FrameArg>,
    /// The items drawn with it, where the caller drew them itself.
    #[serde(default)]
    art: Option<Vec<String>>,
    /// Else the mark they carry, from its record.
    #[serde(default)]
    drawn: Option<String>,
    /// The document's items with this module's metadata.
    #[serde(default)]
    stamped: Vec<StampedItem>,
}

impl From<PlacedArg> for PlacedTable {
    fn from(p: PlacedArg) -> Self {
        PlacedTable {
            shapes: placed_shapes(&p.stamped, &p.frame_id, Some(p.sheet)),
            frame: p.frame_id,
            story: p.story_id,
            table: p.table_id,
            sheet: p.sheet,
            stands: p.stands.into(),
            at: p
                .at
                .map(|f| Place::in_frame(f.page_id, f.bounds, f.item_transform, f.page_origin)),
            art: match (p.art, p.drawn) {
                (Some(ids), _) => ids,
                (None, Some(mark)) => marked_items(&p.stamped, &mark),
                (None, None) => Vec::new(),
            },
        }
    }
}

/// A placed table to bring up to date.
#[derive(Debug, Deserialize)]
struct Update {
    placed: PlacedArg,
    next: PageContent,
    metrics: Metrics,
    binding: Shown,
    known: Known,
}

#[derive(Debug, Deserialize)]
struct ChainPage {
    content: PageContent,
    metrics: Metrics,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChainTableArg {
    table_id: String,
    #[serde(flatten)]
    stands: StandingArg,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChainArg {
    story_id: String,
    /// The chain's first frame.
    head: String,
    binding: Shown,
    areas: Vec<String>,
    #[serde(default)]
    repeat_header_rows: u32,
}

#[derive(Debug, Deserialize)]
struct PresetArg {
    /// The item's stamp and its live preset.
    value: String,
    preset: String,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "door",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Request {
    /// What to measure and read before a table with this content is written.
    Read {
        content: PageContent,
    },
    /// Place tables, each in its frame; `gap_pt`: each under the one before.
    Place {
        tables: Vec<NewTableArg>,
        #[serde(default)]
        gap_pt: Option<f64>,
        known: Known,
    },
    /// Bring a table up to date; a new one (`t0`) replaces it when what it
    /// shows is not given.
    Refresh(Box<Update>),
    /// Take a placed table off the page with all that was drawn over it.
    Remove {
        placed: PlacedArg,
    },
    /// Write a table's binding alone.
    Stamp {
        frame_id: String,
        story_id: String,
        table_id: String,
        /// The mark in its record.
        #[serde(default)]
        drawn: Option<String>,
        shown: ShownContent,
        binding: Shown,
    },
    Paginate {
        chain: ChainArg,
        pages: Vec<ChainPage>,
        tables: Vec<ChainTableArg>,
        known: Known,
    },
    /// The record of a chain whose tables have the ids `tables`.
    ChainRecord {
        chain: ChainArg,
        pages: Vec<ShownContent>,
        tables: Vec<String>,
    },
    ReadChart {
        geometry: ChartGeometry,
    },
    Chart {
        geometry: ChartGeometry,
        page_id: PageId,
        /// The page's place in its spread, when the caller knows it.
        #[serde(default)]
        page_origin: Option<(f64, f64)>,
        /// Its top left corner on the page.
        corner: (f64, f64),
        binding: Shown,
        metrics: Metrics,
        known: Known,
    },
    TableBox {
        content: PageContent,
        #[serde(default)]
        corner: Option<(f64, f64)>,
    },
    FlowBox {
        page: PageBox,
        bounds: Bounds,
        content: PageContent,
    },
    ChartBox {
        page: PageBox,
        #[serde(default)]
        selection: Option<Bounds>,
    },
    Follow {
        chart: Bounds,
        art: Bounds,
        now: Bounds,
        scale: bool,
    },
    PresetWrites {
        items: Vec<PresetArg>,
    },
    /// The number of a workbook that takes the place of the one with the
    /// numbers `held`, the frames with the metadata `values` on the pages.
    NextWorkbook {
        held: Vec<Option<u32>>,
        values: Vec<String>,
    },
    /// The swatches a placement of these would make.
    Palette {
        charts: Vec<Vec<Primitive>>,
        regions: Vec<PageContent>,
    },
    /// The swatches of these colours in one facet, and the making of those
    /// the document lacks.
    Swatches {
        facet: Facet,
        colors: Vec<String>,
        known: Known,
    },
    /// The character properties each cell style states.
    TextProps {
        styles: Vec<LoweredStyle>,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToRead {
    /// One per column: its longest text.
    texts: Vec<Option<TextToMeasure>>,
    /// Which of the document's ids to read, and whether the frame's place.
    colors: bool,
    gradients: bool,
    cell_styles: bool,
    place: bool,
    /// The page's place in its spread, which shapes are drawn from.
    origin: bool,
    /// What the page cannot hold.
    losses: Vec<String>,
}

#[derive(Debug, Serialize)]
struct TableAnswer {
    bounds: Bounds,
    widths: Vec<f64>,
    /// The mark of the items drawn with it.
    drawn: Option<String>,
}

#[derive(Debug, Serialize)]
struct Written<T> {
    ops: Vec<Mutation>,
    /// The cells' text formatting, for the end of the batch. A caller whose
    /// batch is refused may leave it out.
    styles: Vec<Mutation>,
    #[serde(flatten)]
    more: T,
}

#[derive(Debug, Serialize)]
struct Tables {
    tables: Vec<TableAnswer>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Refreshed {
    widths: Vec<f64>,
    drawn: Option<String>,
    /// The rows of the document's own header band above the workbook's.
    header_rows: usize,
    /// Whether a new table (`t0`) takes the old one's place.
    anew: bool,
    outcome: Outcome,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Pages {
    widths: Vec<Vec<f64>>,
    /// The rows of the document's own header band above each page's.
    header_rows: Vec<usize>,
    outcome: Outcome,
    /// Whether the batch carries the chain's record.
    recorded: bool,
}

#[derive(Debug, Serialize)]
struct ChartAnswer {
    ops: Vec<Mutation>,
    anchor: Option<String>,
    art: Option<Bounds>,
    #[serde(rename = "box")]
    chart_box: Bounds,
}

/// A swatch of the workbook's palette, as `createSwatch` takes it.
#[derive(Debug, Serialize)]
struct PaletteSwatch {
    spec: SwatchSpec,
    facet: Facet,
    hex: String,
}

#[derive(Debug, Serialize)]
struct Swatches {
    ops: Vec<Mutation>,
    /// One per colour asked for; none for what is no colour.
    ids: Vec<Option<String>>,
}

#[derive(Debug, Serialize)]
struct TextProp {
    path: PropertyPath,
    value: Value,
}

fn written<T>(batch: Batch, more: T) -> Written<T> {
    let Batch { ops, styles, .. } = batch.once_each();
    Written { ops, styles, more }
}

fn has_gradient(content: &PageContent) -> bool {
    let shape = content.shapes.iter().filter_map(|s| s.fx.as_ref());
    shape.clone().any(|fx| fx.gradient.is_some())
        || content.sparklines.iter().any(|s| prims_gradient(&s.prims))
}

fn prims_gradient(prims: &[Primitive]) -> bool {
    prims
        .iter()
        .any(|p| p.shape_fx().is_some_and(|fx| fx.gradient.is_some()))
}

fn to_read(content: &PageContent) -> ToRead {
    let drawn = !content.shapes.is_empty()
        || !content.pictures.is_empty()
        || !content.sparklines.is_empty()
        || !content.cells.databars.is_empty()
        || !content.cells.icons.is_empty();
    let palette = !workbook_palette(&[], std::slice::from_ref(content)).is_empty();
    ToRead {
        texts: column_texts(content),
        colors: drawn || palette || super::cell_text::has_character_formats(content),
        gradients: has_gradient(content),
        cell_styles: needs_styles(content),
        place: drawn || super::art::has_diagonals(content),
        origin: !content.shapes.is_empty(),
        losses: losses(content),
    }
}

fn update(u: Update, workbook: Option<u32>) -> Written<Refreshed> {
    let binding = u.binding.of(workbook);
    let widths = Sizes::new(&u.next, &u.metrics, binding.sizing.sheet_sized()).widths;
    let placed = PlacedTable::from(u.placed);
    let mut batch = placed.refresh(&u.next, &widths, &binding, &u.known);
    let more = Refreshed {
        widths,
        drawn: batch.marks.pop().flatten(),
        header_rows: placed.stands.header_rows,
        anew: placed.stands.wrote.is_none(),
        outcome: std::mem::take(&mut batch.outcome),
    };
    written(batch, more)
}

type ChainPages = Vec<ShownTable>;

fn chain_request<'a>(
    c: &'a ChainArg,
    binding: &'a Binding,
    pages: &'a ChainPages,
    tables: &'a [(String, Standing)],
) -> ChainRequest<'a> {
    ChainRequest {
        story: &c.story_id,
        head: &c.head,
        binding,
        areas: &c.areas,
        repeat_header_rows: c.repeat_header_rows,
        pages,
        tables,
    }
}

fn json<T: Serialize>(v: &T) -> Result<String, String> {
    serde_json::to_string(v).map_err(|e| e.to_string())
}

/// Answer one request about the document's workbook `workbook`
/// ([`SheetSession::workbook`](crate::session::SheetSession::workbook)); an
/// error is one the caller sent wrongly.
pub fn answer(request: &str, workbook: Option<u32>) -> Result<String, String> {
    let request: Request = serde_json::from_str(request).map_err(|e| e.to_string())?;
    match request {
        Request::Read { content } => json(&to_read(&content)),
        Request::Place {
            tables,
            gap_pt,
            known,
        } => {
            let mut new: Vec<NewTable> = tables
                .into_iter()
                .map(|t| {
                    let binding = t.binding.of(workbook);
                    NewTable {
                        sizes: Sizes::new(&t.content, &t.metrics, binding.sizing.sheet_sized()),
                        content: t.content,
                        binding,
                        sheet: t.sheet,
                        page: t.page_id,
                        page_origin: t.page_origin,
                        bounds: t.bounds,
                        fit_height: t.fit_height,
                    }
                })
                .collect();
            if let Some(gap) = gap_pt {
                stack(&mut new, gap);
            }
            let mut batch = place(&new, &known);
            let marks = std::mem::take(&mut batch.marks);
            let tables = new
                .into_iter()
                .zip(marks)
                .map(|(t, drawn)| TableAnswer {
                    bounds: t.frame(),
                    widths: t.sizes.widths,
                    drawn,
                })
                .collect();
            json(&written(batch, Tables { tables }))
        }
        Request::Refresh(u) => json(&update(*u, workbook)),
        Request::Remove { placed } => json(&PlacedTable::from(placed).remove()),
        Request::Stamp {
            frame_id,
            story_id,
            table_id,
            drawn,
            shown,
            binding,
        } => {
            let ids = Some((story_id.as_str(), table_id.as_str()));
            let binding = Binding {
                table: Some(TableRecord {
                    drawn,
                    ..table_record(ids, &shown.content, &shown.widths)
                }),
                ..binding.of(workbook)
            };
            json(&stamp(ElementId::TextFrame(frame_id), &binding))
        }
        Request::Paginate {
            chain,
            pages,
            tables,
            known,
        } => {
            let binding = chain.binding.clone().of(workbook);
            let pages: ChainPages = pages
                .into_iter()
                .map(|p| {
                    let widths = Sizes::new(&p.content, &p.metrics, false).widths;
                    (p.content, widths)
                })
                .collect();
            let tables: Vec<_> = tables
                .into_iter()
                .map(|t| (t.table_id, Standing::from(t.stands)))
                .collect();
            let mut batch = paginate(&chain_request(&chain, &binding, &pages, &tables), &known);
            let recorded = batch.stamps(&chain.head);
            let anew = tables.iter().any(|(_, t)| t.wrote.is_none());
            let bands = tables.iter().map(|(_, t)| t.header_rows);
            let bands = bands.filter(|_| !anew).chain(std::iter::repeat(0));
            let more = Pages {
                header_rows: bands.take(pages.len()).collect(),
                outcome: std::mem::take(&mut batch.outcome),
                widths: pages.into_iter().map(|(_, w)| w).collect(),
                recorded,
            };
            json(&written(batch, more))
        }
        Request::ChainRecord {
            chain,
            pages,
            tables,
        } => {
            let binding = chain.binding.clone().of(workbook);
            let pages: ChainPages = pages.into_iter().map(|p| (p.content, p.widths)).collect();
            let record = chain_request(&chain, &binding, &pages, &[]).record(&tables);
            json(&stamp(ElementId::TextFrame(chain.head), &record))
        }
        Request::ReadChart { geometry } => {
            let texts = labels(&geometry)
                .into_iter()
                .map(|l| {
                    Some(TextToMeasure {
                        family: String::new(),
                        style: None,
                        text: l.text.into(),
                        size_pt: l.size_pt,
                    })
                })
                .collect();
            json(&ToRead {
                texts,
                colors: true,
                gradients: prims_gradient(&geometry.prims),
                cell_styles: false,
                place: false,
                origin: prims_gradient(&geometry.prims),
                losses: Vec::new(),
            })
        }
        Request::Chart {
            geometry,
            page_id,
            page_origin,
            corner: (top, left),
            binding,
            metrics,
            known,
        } => {
            let chart_box = [
                top,
                left,
                top + geometry.height_pt,
                left + geometry.width_pt,
            ];
            let binding = Binding {
                chart_box: Some(chart_box),
                ..binding.of(workbook)
            };
            let at = Place {
                page: page_id,
                top,
                left,
                page_origin: page_origin.unwrap_or_default(),
            };
            let d = draw_chart(
                &geometry,
                &at,
                page_origin.is_some(),
                &binding,
                known.colors.as_ref(),
                &metrics,
            );
            json(&ChartAnswer {
                ops: d.ops,
                anchor: d.anchor,
                art: d.art,
                chart_box,
            })
        }
        Request::TableBox { content, corner } => json(&table_box(&content, corner)),
        Request::FlowBox {
            page,
            bounds,
            content,
        } => json(&flow_box(&page, bounds, &content)),
        Request::ChartBox { page, selection } => json(&chart_box(&page, selection, CHART_SIZE_PT)),
        Request::Follow {
            chart,
            art,
            now,
            scale,
        } => json(&follow(chart, art, now, scale)),
        Request::PresetWrites { items } => {
            let writes: Vec<PresetWrite> = items
                .iter()
                .filter_map(|i| Some((Stamp::parse(&i.value)?, &i.preset)))
                .filter(|(stamp, _)| stamp.workbook == workbook)
                .filter_map(|(stamp, preset)| preset_write(&stamp, preset))
                .collect();
            json(&writes)
        }
        Request::NextWorkbook { held, values } => {
            json(&next_workbook(held, values.iter().map(String::as_str)))
        }
        Request::Palette { charts, regions } => {
            let entry = |e: PaletteEntry| PaletteSwatch {
                spec: e.spec(),
                facet: e.facet,
                hex: e.hex,
            };
            let entries = workbook_palette(&charts, &regions).into_iter().map(entry);
            json(&entries.collect::<Vec<_>>())
        }
        Request::Swatches {
            facet,
            colors,
            known,
        } => {
            let mut set = Colors::default();
            colors.iter().for_each(|c| set.add(facet, c));
            json(&Swatches {
                ops: set.mint(known.colors.as_ref()),
                ids: colors.iter().map(|c| facet.swatch_of(c)).collect(),
            })
        }
        Request::TextProps { styles } => {
            let of = |s: &LoweredStyle| -> Vec<TextProp> {
                let props = character_format(s).props.into_iter();
                props
                    .map(|(path, value)| TextProp { path, value })
                    .collect()
            };
            json(&styles.iter().map(of).collect::<Vec<_>>())
        }
    }
}
