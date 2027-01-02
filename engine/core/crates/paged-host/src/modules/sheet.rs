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

//! The sheet module's objects and commands: the document's workbook, its
//! sheets, cells, ranges, names, tables and charts (sheet ADR 539). What they
//! are and do is `sheet-file`'s; the host stores the workbook they change as
//! a version of the document's, and refreshes what the pages show of it.

mod fields;

use std::path::Path;
use std::sync::LazyLock;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use paged_canvas::channel::HostObjectError;
use paged_canvas::view_print::ViewPrint;
use paged_sniff::office::DocumentFile;
use paged_wire::Address;
use serde_json::{json, Map, Value};
use sheet_file::objects::{self, Held};
use sheet_file::session::{SessionError, SheetSession};

use super::fields::{address as item_address, FieldKind};
use super::manifest::Manifest;
use super::{failed, invalid, values, Answer, Module, Object, Op, Read};
use crate::workbook::{self, refusal, Source, NO_WORKBOOK_OPEN};
use crate::DocSession;

macro_rules! bundle {
    ($file:literal) => {
        (
            $file,
            include_str!(concat!(
                "../../../../../../modules/sheet/packages/sheet-bundle/",
                $file
            )),
        )
    };
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        bundle!("manifest.json").1,
        &[
            bundle!("object-model/workbook.schema.json"),
            bundle!("object-model/sheet.schema.json"),
            bundle!("object-model/cell.schema.json"),
            bundle!("object-model/range.schema.json"),
            bundle!("object-model/namedRange.schema.json"),
            bundle!("object-model/table.schema.json"),
            bundle!("object-model/chart.schema.json"),
        ],
    )
});

const WORKBOOK: &str = "plugin:media.paged.sheet/workbook/main";

const SELECTION: &str = "it acts on the cells selected in the grid";
const CARD: &str = "it opens a card of the grid";
const SESSION: &str = "a published range is an offer to the other modules of an open editor, \
    which the document does not keep: a data source reads the workbook itself";

pub(super) struct Sheet;

fn address(kind: &str, id: &str) -> String {
    format!("plugin:media.paged.sheet/{kind}/{id}")
}

/// The id of the object `address` when it is a `kind` of this module.
fn id_of<'a>(address: &'a str, kind: &str) -> Option<&'a str> {
    let rest = address.strip_prefix("plugin:media.paged.sheet/")?;
    rest.strip_prefix(kind)?.strip_prefix('/')
}

/// The sheet a call means that names none: the first one shown, as the editor
/// has it open.
fn active(s: &SheetSession) -> Option<u16> {
    let sheets = s.list_sheets();
    let shown = sheets.iter().find(|x| x.state == "visible");
    shown.or(sheets.first()).map(|x| x.id)
}

fn text_of<'a>(args: &'a Map<String, Value>, name: &str) -> &'a str {
    args.get(name).and_then(Value::as_str).unwrap_or_default()
}

fn frames(ids: &[String]) -> Value {
    let frames: Vec<String> = ids.iter().map(|id| format!("textFrame:{id}")).collect();
    json!({ "frame": frames.first(), "frames": frames })
}

/// Take a workbook in as the document's.
fn adopt(doc: &mut DocSession, source: &Source) -> Answer<Value> {
    workbook::adopt(doc, source).map_err(failed)?;
    Ok(json!(WORKBOOK))
}

/// Let what shows a workbook the document had before show its own.
fn relink(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let named = args.get("items").and_then(Value::as_array).map(|items| {
        let item = |item: &Value| {
            let text = item.as_str().unwrap_or_default();
            let item = Address::parse(text).ok().and_then(|a| a.to_element_id());
            item.ok_or_else(|| invalid(format!("{text} shows nothing of a workbook")))
        };
        items.iter().map(item).collect::<Answer<Vec<_>>>()
    });
    let done = workbook::relink(doc, named.transpose()?.as_deref())?;
    let mut relinked: Vec<String> = done.items.iter().map(item_address).collect();
    relinked.sort_unstable();
    let left = done.left.iter().map(|(item, former)| {
        let (item, sheet) = (item_address(item), &former.sheet);
        match former.chart {
            Some(chart) => json!({ "item": item, "sheet": sheet, "chart": chart }),
            None => json!({ "item": item, "sheet": sheet }),
        }
    });
    let mut left: Vec<Value> = left.collect();
    left.sort_by_cached_key(|l| l["item"].to_string());
    Ok(json!({ "relinked": relinked, "left": left }))
}

/// A command of the workbook that changes it, by its short name.
fn change(doc: &mut DocSession, name: &str, args: &Map<String, Value>) -> Answer<Value> {
    let (value, done) = workbook::write_live(doc, |s| {
        let active = active(s);
        let ran = objects::command(s, name, args, active)?;
        Ok((ran.value, ran.written.unwrap_or_default()))
    })?;
    Ok(match name {
        "addSheet" | "duplicateSheet" => {
            json!(address("sheet", value.as_str().unwrap_or_default()))
        }
        "deleteChart" | "deleteObject" => json!(done.copies),
        _ => value,
    })
}

/// One that only reads it.
fn ask(doc: &mut DocSession, name: &str, args: &Map<String, Value>) -> Answer<Value> {
    let answer = workbook::read_live(doc, |_, live| {
        let session = live.session();
        let active = active(session);
        let ran = objects::command(session, name, args, active).map_err(refusal)?;
        Ok(ran.value)
    })?;
    answer.ok_or_else(|| failed(NO_WORKBOOK_OPEN))
}

/// The printed pages in a PDF: the scenes the editor prints, one after
/// another, in the engine's own file.
fn export_pdf(doc: &mut DocSession, args: &Map<String, Value>) -> Answer<Value> {
    let answer = workbook::read_live(doc, |doc, live| {
        let book = live.book().name;
        let stem = Path::new(&book).file_stem();
        let stem = stem.map_or("Book1".into(), |s| s.to_string_lossy());
        let title = text_of(args, "title");
        let title = if title.is_empty() { &*stem } else { title };
        let session = live.session();
        let scope = objects::print_scope(session, args).map_err(refusal)?;
        let pages = session.print_pages(&scope).map_err(refused_print)?.len();
        if pages == 0 {
            return Err(failed("There is nothing to print."));
        }
        let look = session.page_view_options(&book, workbook::clock_ms());
        let model = doc.model().map_err(failed)?;
        let mut print = ViewPrint::begin(Some(title.to_string())).map_err(failed)?;
        for index in 0..u32::try_from(pages).unwrap_or(u32::MAX) {
            let page = session.page_view(&scope, index, &look);
            let mut picture = |key: &str| session.view_picture(key).ok();
            print
                .add_beside(page.map_err(refused_print)?, model, &mut picture)
                .map_err(failed)?;
        }
        let pdf = print.finish().map_err(failed)?;
        Ok(json!({
            "bytes": STANDARD.encode(&pdf.bytes),
            "fileName": format!("{stem}.pdf"),
            "pages": pdf.pages,
            "missingFaces": pdf.missing,
        }))
    })?;
    answer.ok_or_else(|| failed(NO_WORKBOOK_OPEN))
}

fn refused_print(e: SessionError) -> HostObjectError {
    refusal(e.into())
}

impl Module for Sheet {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[
            ("cutSelection", SELECTION),
            ("toggleFilter", SELECTION),
            ("hideSelection", SELECTION),
            ("unhideSelection", SELECTION),
            ("groupSelection", SELECTION),
            ("ungroupSelection", SELECTION),
            ("circleInvalid", "it marks cells in the grid on screen"),
            ("formatCells", CARD),
            ("pasteSpecial", CARD),
            ("dataValidation", CARD),
            ("goalSeek", CARD),
            ("newComment", CARD),
            ("publishDataset", SESSION),
            ("unpublishDataset", SESSION),
            (
                "sheetFromDataset",
                "the datasets it reads are those the modules of an open editor offer",
            ),
        ]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        let held = workbook::read_live(doc, |_, live| {
            let book = live.book();
            objects::read(live.session(), &book, &object.kind, &object.id, path).map_err(refusal)
        })?;
        match held {
            Some(Held::Value(value)) => Ok(Read::Value(value)),
            Some(Held::Mixed) => Ok(Read::Mixed),
            None => Err(super::unknown(NO_WORKBOOK_OPEN)),
        }
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        let sheet = within.and_then(|a| id_of(a, "sheet"));
        let ids = workbook::read_live(doc, |_, live| {
            objects::list(live.session(), kind, sheet, None).map_err(refusal)
        })?;
        Ok(ids.unwrap_or_default())
    }

    fn host_of(&self, doc: &mut DocSession, _: &Object) -> Option<String> {
        workbook::table_frame(doc).map(|id| format!("textFrame:{id}"))
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let own: Vec<objects::Op> = ops.iter().map(sheet_op).collect();
        let refs = workbook::style_refs(doc, &objects::needs(&own))?;
        let ((), done) = workbook::write_live(doc, |s| Ok(((), objects::write(s, &own, &refs)?)))?;
        let kinds = ops.iter().filter_map(|op| match op {
            Op::Create { kind, .. } => Some(kind),
            _ => None,
        });
        let created = kinds.zip(&done.written.created);
        Ok(created.map(|(kind, id)| address(kind, id)).collect())
    }

    fn counts(&self) -> &'static [&'static str] {
        &["contentVersion"]
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        match name {
            "newWorkbook" => adopt(doc, &Source::New),
            "importXlsx" | "importOds" => {
                let kind = match name {
                    "importOds" => DocumentFile::OpenWorkbook,
                    _ => DocumentFile::Workbook,
                };
                let bytes = values::base64_of(text_of(&args, "bytes"));
                let bytes = bytes.ok_or_else(|| invalid("bytes is not base64"))?;
                adopt(doc, &Source::File(kind, &bytes, text_of(&args, "name")))
            }
            "importCsv" => {
                let (text, file) = (text_of(&args, "text"), text_of(&args, "name"));
                adopt(doc, &Source::Text(text, file))
            }
            "lowerToFrame" => {
                let ask = objects::Ask {
                    reference: text_of(&args, "range").into(),
                    ..objects::Ask::default()
                };
                let ids = workbook::place_ask(doc, &ask)?;
                Ok(json!({ "frame": ids.first().map(|id| format!("textFrame:{id}")) }))
            }
            "place" => {
                let ask = serde_json::from_value(Value::Object(args));
                let ask = ask.map_err(|e| invalid(e.to_string()))?;
                workbook::place_ask(doc, &ask).map(|ids| frames(&ids))
            }
            "lowerChartToFrame" => {
                let chart = args
                    .get("chart")
                    .and_then(Value::as_u64)
                    .unwrap_or(u64::MAX);
                let chart = u32::try_from(chart).map_err(|_| invalid("chart is not a chart"))?;
                workbook::place_chart(doc, chart)?;
                Ok(json!(true))
            }
            "relink" => relink(doc, &args),
            "findInSheet" => {
                let found = ask(doc, name, &args)?;
                let ids = found
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str);
                Ok(ids.map(|id| address("cell", id)).collect())
            }
            "exportCsv" | "listObjects" | "pageSetup" | "printPages" => ask(doc, name, &args),
            "exportPdf" => export_pdf(doc, &args),
            _ if objects::is_command(name) => change(doc, name, &args),
            other => Err(failed(format!("{other} has no native implementation"))),
        }
    }
}

fn sheet_op(op: &Op) -> objects::Op {
    match op.clone() {
        Op::Set {
            object: Object { kind, id },
            path,
            value,
        } => objects::Op::Set {
            kind,
            id,
            path,
            value,
        },
        Op::Create { kind, props, .. } => objects::Op::Create { kind, props },
        Op::Delete {
            object: Object { kind, id },
        } => objects::Op::Delete { kind, id },
    }
}
