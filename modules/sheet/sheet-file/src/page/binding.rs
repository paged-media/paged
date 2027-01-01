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

//! What makes a frame a SHEET frame: which sheet and range it shows, how,
//! and what a later session needs to find and refresh its table (sheet
//! ADR 510, 522, 536).
//!
//! It is this module's metadata on the page item, `{v, data}`, in the
//! document's own KeyValue pairs, so it survives IDML and a reader that
//! knows nothing of it. Anything malformed in it is dropped, never the
//! document: a foreign value is "not a sheet frame".

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::json::js_json;

/// This module's key among a page item's metadata.
pub const BINDING_KEY: &str = "x-paged:media.paged.sheet";

/// The version written. A v1 binding is a fixed range with measured widths:
/// it reads as locked, so the frame keeps what it shows.
const VERSION: u32 = 2;

/// Where a frame's window starts, and whether scrolling may move it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// The first scrolled cell, A1.
    pub top_left: String,
    pub lock: bool,
}

impl View {
    /// The first cell shown, `(row, column)` from 0.
    pub fn first(&self) -> Option<(u32, u32)> {
        let (row, col, ..) = sheet_core::parse_a1(&self.top_left)?;
        Some((row, col))
    }
}

/// What the page shows besides the cells.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Print {
    pub headings: bool,
    pub gridlines: bool,
}

/// How the table's columns are sized and what the frame shows of the range.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sizing {
    /// The sheet's own widths, and the window of it that fits the frame.
    Window,
    /// The range, its columns as wide as their text needs.
    #[default]
    Fit,
    /// The range, with the window's look, going on over pages the engine
    /// adds.
    Flow,
}

impl Sizing {
    /// Whether the table keeps the sheet's own column widths.
    pub fn sheet_sized(self) -> bool {
        self != Sizing::Fit
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "window" => Sizing::Window,
            "flow" => Sizing::Flow,
            _ => Sizing::Fit,
        }
    }
}

/// Leading rows and columns held fixed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Freeze {
    pub rows: u32,
    pub cols: u32,
}

/// The table a frame holds, for a later session: the hash of what it shows
/// and the widths it was sized with. The story and the id are missing on a
/// table placed in one batch with its frame, whose binding could not name
/// them yet; they are read off the page instead.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRecord {
    pub story_id: Option<String>,
    pub table_id: Option<String>,
    pub hash: String,
    pub widths: Vec<f64>,
    /// The mark of the items drawn with the table, which a refresh draws
    /// again.
    pub drawn: Option<String>,
}

/// One table of a range that goes on over a chain of frames.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainTable {
    pub table_id: String,
    pub hash: String,
    pub widths: Vec<f64>,
}

/// On the first frame of such a chain: the areas it shows (none: the
/// binding's range), the rows every frame repeats, and its tables in order.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chain {
    pub areas: Option<Vec<String>>,
    pub repeat_header_rows: u32,
    pub tables: Vec<ChainTable>,
}

/// `(top, left, bottom, right)`, pt.
pub type Bounds = [f64; 4];

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub sheet: String,
    /// The range, A1. The workbook resolves it.
    pub range: String,
    /// Which of the document's workbooks it is of ([`next_workbook`]); none
    /// for the first.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workbook: Option<u32>,
    /// The version of the workbook the frame shows.
    pub content_version: u64,
    pub table: Option<TableRecord>,
    pub view: View,
    pub print: Print,
    pub freeze: Option<Freeze>,
    pub sizing: Sizing,
    /// A placed chart's box on its page: where a later session draws it
    /// again, and how large.
    #[serde(rename = "box")]
    pub chart_box: Option<Bounds>,
    /// The outline of the item that carries this binding when the chart was
    /// drawn: against where it stands now it tells how the chart was moved.
    pub art: Option<Bounds>,
    pub chain: Option<Chain>,
}

/// The first cell of an A1 range, without its sheet or `$`.
pub fn range_top_left(range: &str) -> String {
    let body = range.rsplit('!').next().unwrap_or(range);
    let first = body.split(':').next().unwrap_or("");
    let cell = first.replace('$', "").to_uppercase();
    if cell.is_empty() {
        "A1".into()
    } else {
        cell
    }
}

/// The number of a workbook that takes the place of another in a document
/// (sheet ADR 543): above the ones it `held` and those the frames with the
/// metadata `values` show. None, a document's first, where there is neither.
pub fn next_workbook<'a>(
    held: impl IntoIterator<Item = Option<u32>>,
    values: impl IntoIterator<Item = &'a str>,
) -> Option<u32> {
    let values = values.into_iter();
    let shown = values.filter_map(|v| Some(Binding::parse(v)?.workbook));
    let numbers = held.into_iter().chain(shown).map(|n| n.unwrap_or(1));
    numbers.max().map(|last| last + 1)
}

/// The chart a placement shows, by its number in the workbook.
pub fn chart_index(binding: &Binding) -> Option<u32> {
    binding.range.strip_prefix("chart:")?.parse().ok()
}

/// What a placement shows of a workbook the document had before, and whether
/// the one it has now has it too (sheet ADR 543).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Former {
    pub sheet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chart: Option<u32>,
    pub there: bool,
}

impl Binding {
    /// A frame that shows `range` of `sheet` as it is at `content_version`.
    pub fn new(sheet: &str, range: &str, content_version: u64) -> Self {
        Binding {
            sheet: sheet.into(),
            range: range.into(),
            workbook: None,
            content_version,
            table: None,
            view: View {
                top_left: range_top_left(range),
                lock: false,
            },
            print: Print::default(),
            freeze: None,
            sizing: Sizing::Fit,
            chart_box: None,
            art: None,
            chain: None,
        }
    }

    /// As the frame's metadata holds it.
    pub fn value(&self) -> String {
        #[derive(Serialize)]
        struct Envelope<'a> {
            v: u32,
            data: &'a Binding,
        }
        js_json(&Envelope {
            v: VERSION,
            data: self,
        })
    }

    pub fn parse(value: &str) -> Option<Binding> {
        let env: Value = serde_json::from_str(value).ok()?;
        let v = env.get("v")?.as_f64()?;
        let d = env.get("data")?;
        let version = d.get("contentVersion")?.as_f64()?;
        let mut b = Binding::new(
            d.get("sheet")?.as_str()?,
            d.get("range")?.as_str()?,
            version as u64,
        );
        b.workbook = d.get("workbook").and_then(count).filter(|n| *n > 1);
        b.table = d.get("table").and_then(table_record);
        if v == 1.0 {
            b.view.lock = true;
            return Some(b);
        }
        if v != f64::from(VERSION) {
            return None;
        }
        let flag =
            |of: &str, key: &str| d.get(of).and_then(|o| o.get(key)).and_then(Value::as_bool);
        if let Some(cell) = d
            .get("view")
            .and_then(|v| v.get("topLeft")?.as_str())
            .filter(|c| is_cell(c))
        {
            b.view.top_left = cell.into();
        }
        b.view.lock = flag("view", "lock").unwrap_or(false);
        b.print = Print {
            headings: flag("print", "headings").unwrap_or(false),
            gridlines: flag("print", "gridlines").unwrap_or(false),
        };
        b.freeze = d.get("freeze").and_then(|f| {
            Some(Freeze {
                rows: count(f.get("rows")?)?,
                cols: count(f.get("cols")?)?,
            })
        });
        b.sizing = Sizing::parse(d.get("sizing").and_then(Value::as_str).unwrap_or(""));
        b.chart_box = d.get("box").and_then(bounds);
        b.art = d.get("art").and_then(bounds);
        b.chain = d.get("chain").and_then(chain);
        Some(b)
    }
}

/// A plain A1 cell in upper case.
fn is_cell(s: &str) -> bool {
    let letters = s.bytes().take_while(u8::is_ascii_uppercase).count();
    let digits = &s[letters..];
    (1..=3).contains(&letters)
        && (1..=7).contains(&digits.len())
        && !digits.starts_with('0')
        && digits.bytes().all(|b| b.is_ascii_digit())
}

fn count(v: &Value) -> Option<u32> {
    v.as_f64()
        .filter(|n| n.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(n))
        .map(|n| n as u32)
}

fn numbers(v: &Value) -> Option<Vec<f64>> {
    v.as_array()?.iter().map(Value::as_f64).collect()
}

fn bounds(v: &Value) -> Option<Bounds> {
    numbers(v)?.try_into().ok()
}

fn string(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(Into::into)
}

fn table_record(t: &Value) -> Option<TableRecord> {
    let (story, table) = (t.get("storyId"), t.get("tableId"));
    let (story_id, table_id) = (string(story), string(table));
    // Both or neither.
    let named = story.is_some() || table.is_some();
    if named && (story_id.is_none() || table_id.is_none()) {
        return None;
    }
    Some(TableRecord {
        story_id,
        table_id,
        hash: string(t.get("hash"))?,
        widths: numbers(t.get("widths")?)?,
        drawn: string(t.get("drawn")),
    })
}

fn chain(c: &Value) -> Option<Chain> {
    let tables = c.get("tables")?.as_array()?;
    let areas = c.get("areas").and_then(Value::as_array);
    Some(Chain {
        areas: areas.and_then(|a| a.iter().map(|a| string(Some(a))).collect()),
        repeat_header_rows: count(c.get("repeatHeaderRows")?)?,
        tables: tables
            .iter()
            .map(|t| {
                Some(ChainTable {
                    table_id: string(t.get("tableId"))?,
                    hash: string(t.get("hash"))?,
                    widths: numbers(t.get("widths")?)?,
                })
            })
            .collect::<Option<_>>()?,
    })
}
