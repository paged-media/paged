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

//! Workbooks (sheet ADR 538): an Excel, OpenDocument or CSV file opened as a
//! document, placed into one and written back from the one that keeps it.
//!
//! The spreadsheet itself is `sheet-file`'s: its session calculates, and its
//! page modules say what a range or a chart writes. This module drives them
//! on a document of the host as the editor's sheet module does on its own:
//! the same operations, and the workbook kept in the same container parts.

mod commands;
mod live;
mod parts;
mod place;
mod refresh;
mod threads;

use std::path::Path;

use paged_canvas::channel::PROTOCOL_VERSION;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_fmt::text_file;
use paged_sniff::office::{document_file, DocumentFile};
use sheet_file::objects::version;
use sheet_file::page::binding::Print;
use sheet_file::page::shapes::{item_id, preset_write, PresetWrite, Stamp};
use sheet_file::session::csv_file::CsvReadOptions;
use sheet_file::session::files::CsvExportOptions;
use sheet_file::session::{SessionError, SheetInfo, SheetSession};

use crate::error::{Error, Result};
use crate::export::ExportFormat;
use parts::More;
use place::{Cells, Spot, What};

pub(crate) use commands::{
    adopt, place_ask, place_chart, relink, shown, style_refs, table_frame, Shown, Source,
};
pub(crate) use live::{mutate, read as read_live, refusal, write as write_live, NO_WORKBOOK_OPEN};
pub(crate) use place::Placed;
pub(crate) use threads::{opened, settle as settle_threads};

/// The page a workbook opens on, US Letter in points: the editor's for a file
/// that brings no page of its own.
const PAGE_PT: (f32, f32) = (612.0, 792.0);

const NO_WORKBOOK: &str = "this document has no workbook to write: an Excel or CSV file is \
     written of a document that was opened from a spreadsheet or has one placed in it";
const HAS_MACROS: &str = "this workbook has macros: write it as .xlsm, which keeps them";
const NO_MACROS: &str = "this workbook has no macros: write it as .xlsx";

/// What to place of a workbook, as `paged place` and a script say it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Choice<'a> {
    /// The sheet's name; absent, the first one shown.
    pub sheet: Option<&'a str>,
    /// The cells (`B2:D9`, a name, a table); absent, all that are used.
    pub range: Option<&'a str>,
    /// The chart, from 1, among the sheet's or else the workbook's.
    pub chart: Option<u32>,
    pub headings: bool,
    pub gridlines: bool,
}

/// A workbook read from a file or from the document that keeps it.
pub(crate) struct Workbook {
    session: SheetSession,
    /// The name of its file.
    name: String,
    /// The bytes a document keeps of it: the file itself when it is an Excel
    /// workbook, else the workbook that was read from it.
    bytes: Vec<u8>,
}

fn engine(e: SessionError) -> Error {
    Error::engine(e.to_string())
}

fn invalid(e: SessionError) -> Error {
    Error::invalid(e.to_string())
}

/// Whether the file `name` is a spreadsheet: by its content, or, for the text
/// of a table, which looks like any other, by its name too.
pub(crate) fn is_workbook(bytes: &[u8], name: &str) -> bool {
    match document_file(bytes) {
        Some(DocumentFile::Workbook | DocumentFile::OpenWorkbook) => true,
        None => delimiter(name).is_some() && text_file::is_text(bytes),
        _ => false,
    }
}

/// How the text file `name` separates its fields: the tab of a `.tsv`, else
/// what the text shows (`Some(None)`); `None` for a name no table has.
fn delimiter(name: &str) -> Option<Option<char>> {
    match crate::link::extension(Path::new(name)).as_str() {
        "tsv" | "tab" => Some(Some('\t')),
        "csv" => Some(None),
        _ => None,
    }
}

/// What the workbook `path` is called: its own name; one that a file of
/// another kind has, or none, gets the extension its content says.
fn workbook_name(path: &Path, kind: Option<DocumentFile>) -> String {
    let own = path.file_name().unwrap_or_default().to_string_lossy();
    let (known, extension): (&[&str], &str) = match kind {
        Some(DocumentFile::Workbook) => (&["xlsx", "xlsm", "xltx", "xltm"], "xlsx"),
        Some(DocumentFile::OpenWorkbook) => (&["ods", "ots"], "ods"),
        _ => return own.into_owned(),
    };
    if known.contains(&crate::link::extension(path).as_str()) {
        return own.into_owned();
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    format!("{stem}.{extension}")
}

/// The clock, in ms since 1970. A workbook's `TODAY()` is the day in UTC, as
/// the data language's is.
pub(crate) fn clock_ms() -> f64 {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    now.unwrap_or_default().as_secs_f64() * 1000.0
}

impl Workbook {
    /// Read the spreadsheet `bytes`, the file `name`, for the document
    /// `model`; a CSV's numbers and dates in the language `locale`, absent
    /// the one the file shows.
    fn read(
        model: &CanvasModel,
        bytes: &[u8],
        name: &str,
        locale: Option<&str>,
    ) -> Result<Workbook> {
        let path = Path::new(name);
        let kind = document_file(bytes);
        let file = workbook_name(path, kind);
        let ms = clock_ms();
        let now = SheetSession::serial_at(ms);
        let read = match kind {
            Some(DocumentFile::Workbook) => {
                SheetSession::load_xlsx_at(bytes, now).map(|s| (s, Some(bytes.to_vec())))
            }
            Some(DocumentFile::OpenWorkbook) => {
                SheetSession::load_ods(bytes, now).map(|s| (s, None))
            }
            _ => SheetSession::load_delimited(
                bytes,
                &CsvReadOptions {
                    separator: delimiter(name).flatten(),
                    locale,
                    sheet_name: &path.file_stem().unwrap_or_default().to_string_lossy(),
                    now_serial: now,
                    ..CsvReadOptions::default()
                },
            )
            .map(|s| (s, None)),
        };
        let (mut session, own) =
            read.map_err(|e| Error::engine(format!("read the workbook {file}: {e}")))?;
        // The clock once more, now that the workbook's date system is known.
        session.set_clock(ms, 0.0);
        session.set_document_name(&file);
        let bytes = match own {
            Some(bytes) => bytes,
            None => session.save_xlsx().map_err(engine)?,
        };
        let mut book = Workbook {
            session,
            name: file,
            bytes,
        };
        if kind.is_none() {
            book.take_styles(model)?;
        }
        know_styles(&mut book.session, model)?;
        Ok(book)
    }

    /// Give the cells the document's styles: those of a workbook that brings
    /// none of its own.
    fn take_styles(&mut self, model: &CanvasModel) -> Result<()> {
        let styles = model.paragraph_styles().into_iter();
        let styles: Vec<_> = styles.map(|s| (s.self_id, s.name)).collect();
        self.session.use_document_styles(&styles).map_err(engine)?;
        self.bytes = self.session.save_xlsx().map_err(engine)?;
        Ok(())
    }

    /// The workbook the document keeps, if it keeps one, and the stored
    /// version it is when the document names one.
    fn of(model: &CanvasModel) -> Result<Option<(Workbook, Option<String>)>> {
        let Some(kept) = parts::read(model) else {
            return Ok(None);
        };
        let session = SheetSession::load_xlsx_at(&kept.bytes, SheetSession::serial_at(clock_ms()));
        let mut session = session.map_err(|e| {
            Error::engine(format!("read the document's workbook {}: {e}", kept.name))
        })?;
        session.set_workbook(kept.number);
        match &kept.more {
            More::Slots(slots) => session.restore_chart_slots(slots).map_err(engine)?,
            // What a version saved long ago cannot do again, its file lacks.
            More::Version(meta) => {
                version::restore(&mut session, meta).map_err(|e| Error::engine(e.to_string()))?;
            }
        }
        session.set_document_name(&kept.name);
        know_styles(&mut session, model)?;
        let version = matches!(kept.more, More::Version(_)).then(|| parts::label(model));
        let book = Workbook {
            session,
            name: kept.name,
            bytes: kept.bytes,
        };
        Ok(Some((book, version.flatten())))
    }

    /// The first sheet shown.
    fn first_sheet(&self) -> Option<SheetInfo> {
        let sheets = self.session.list_sheets();
        let shown = sheets.iter().position(|s| s.state == "visible");
        sheets.into_iter().nth(shown.unwrap_or(0))
    }

    /// The first sheet shown and the names of the others, when there are any.
    fn first_of_several(&self) -> Option<(String, String)> {
        let first = self.first_sheet()?;
        let sheets = self.session.list_sheets().into_iter();
        let others: Vec<String> = sheets
            .filter(|s| s.id != first.id)
            .map(|s| s.name)
            .collect();
        (!others.is_empty()).then(|| (first.name, others.join(", ")))
    }

    fn sheet_named(&self, name: &str) -> Result<SheetInfo> {
        let sheets = self.session.list_sheets();
        let same = |s: &&SheetInfo| s.name.to_lowercase() == name.to_lowercase();
        match sheets.iter().find(same) {
            Some(s) => Ok(s.clone()),
            None => {
                let names: Vec<&str> = sheets.iter().map(|s| s.name.as_str()).collect();
                Err(Error::invalid(format!(
                    "{} has no sheet {name:?} ({})",
                    self.name,
                    names.join(", ")
                )))
            }
        }
    }

    /// What `choice` names: a chart, or cells; a chart sheet shows its chart.
    fn chosen(&self, choice: Choice) -> Result<What> {
        let named = choice.sheet.map(|n| self.sheet_named(n)).transpose()?;
        if let Some(n) = choice.chart {
            let charts = self.session.list_charts().into_iter();
            let of = |host: u16| named.as_ref().is_none_or(|s| s.id == host);
            let charts: Vec<u32> = charts
                .filter(|c| of(c.host_sheet))
                .map(|c| c.index)
                .collect();
            let place = named.as_ref().map_or(&self.name, |s| &s.name);
            return match charts.get((n as usize).wrapping_sub(1)) {
                Some(&index) => Ok(What::Chart(index)),
                None => Err(Error::invalid(format!(
                    "{place} has no chart {n}: it has {}",
                    charts.len()
                ))),
            };
        }
        let sheet = match named {
            Some(sheet) => sheet,
            None => self
                .first_sheet()
                .ok_or_else(|| Error::invalid(format!("{} has no sheet", self.name)))?,
        };
        if let (Some(index), None) = (sheet.chart, choice.range) {
            return Ok(What::Chart(index));
        }
        let range = match choice.range {
            Some(range) => range.to_string(),
            None => sheet.used_range(),
        };
        // `Costs!A1:B9` is the range of that sheet.
        let (at, whole) = self
            .session
            .resolve_range_a1(sheet.id, &range)
            .map(|r| (r.sheet, r.range))
            .map_err(invalid)?;
        Ok(What::Cells(Cells {
            sheet: at,
            ranges: vec![if range.contains('!') { whole } else { range }],
            print: Print {
                headings: choice.headings,
                gridlines: choice.gridlines,
            },
            ..Cells::default()
        }))
    }

    /// Give a shape the live preset it was given on the page; whether any has
    /// another now.
    fn take_presets(&mut self, model: &CanvasModel) -> Result<bool> {
        let mut changed = false;
        for PresetWrite { id, name, adjusts } in presets_on_pages(model, self.session.workbook()) {
            changed |= self
                .session
                .set_shape_preset(&id, &name, &adjusts)
                .map_err(engine)?;
        }
        Ok(changed)
    }
}

/// Tell the workbook which styles the document has: one it names and the
/// document lacks leaves the cells their own look.
fn know_styles(session: &mut SheetSession, model: &CanvasModel) -> Result<()> {
    let paragraph = model.paragraph_styles().into_iter().map(|s| s.self_id);
    let character = model.character_styles().into_iter().map(|s| s.self_id);
    let cell = model.cell_styles().into_iter().map(|s| s.self_id);
    let ids = paragraph.chain(character).chain(cell).collect();
    let known = session.set_document_styles_available(Some(ids));
    known.map(|_| ()).map_err(engine)
}

/// What the shapes on the pages ask the workbook they are of to write, the
/// document's `workbook`.
fn presets_on_pages(model: &CanvasModel, workbook: Option<u32>) -> Vec<PresetWrite> {
    use paged_mutate::{PropertyPath, Value};
    let written = place::stamped(model).into_iter().filter_map(|item| {
        let stamp = Stamp::parse(&item.value).filter(|s| s.workbook == workbook)?;
        item_id(&item.element)?;
        let props = model.element_properties(&item.element)?.entries;
        let mut presets = props.into_iter().filter_map(|e| match e.value {
            Some(Value::Text(t)) if e.path == PropertyPath::FrameShapePreset => Some(t),
            _ => None,
        });
        preset_write(&stamp, &presets.next()?)
    });
    written.collect()
}

/// A workbook as a document: the first sheet's cells on a page of their own,
/// and the pages they go on over.
pub(crate) struct Document {
    pub paged: Vec<u8>,
    /// The file is a template: what opens is a new workbook made from it.
    pub template: bool,
    /// What is not on the pages.
    pub notes: Vec<String>,
}

/// The document the spreadsheet `bytes` opens as.
pub(crate) fn document(
    bytes: &[u8],
    name: &str,
    locale: Option<&str>,
    fonts: &CanvasOptions,
) -> Result<Document> {
    let failed = |e: String| Error::engine(format!("open the workbook {name}: {e}"));
    let opts = CanvasOptions {
        fonts: fonts.fonts.clone(),
        font_registry: fonts.font_registry.clone(),
        asset_source: fonts.asset_source.clone(),
        ..CanvasOptions::default()
    };
    let mut model = CanvasModel::new_blank("workbook", PAGE_PT.0, PAGE_PT.1, opts)
        .map_err(|e| failed(e.to_string()))?;
    let mut book = Workbook::read(&model, bytes, name, locale)?;
    let what = book.chosen(Choice::default())?;
    let page = model.page_ids().next().cloned();
    let spot = Spot {
        page: page.ok_or_else(|| failed("no page".into()))?,
        frame: None,
    };
    let mut placing = place::plan(&model, &book, &what, &spot)?;
    let apply = |model: &mut CanvasModel, batch| {
        let done = model.apply_mutation(&batch);
        done.map(|_| ()).map_err(|e| failed(format!("{e:?}")))
    };
    placing.apply(|batch| apply(&mut model, batch))?;
    if let Some(threads) = threads::first(&mut book, &model)? {
        apply(&mut model, threads)?;
    }
    placing.keep(&mut model, &book)?;
    let paged = model
        .export_paged(PROTOCOL_VERSION.0)
        .map_err(|e| failed(e.to_string()))?;
    let mut notes = placing.notes;
    if let Some((first, others)) = book.first_of_several() {
        notes.push(format!(
            "the pages show the sheet {first}; the document keeps the workbook's others ({others})"
        ));
    }
    Ok(Document {
        paged,
        template: is_template(&book, bytes),
        notes,
    })
}

/// Whether the file is a template (`.xltx`, `.xltm`): it opens as a workbook
/// that is not saved yet.
fn is_template(book: &Workbook, bytes: &[u8]) -> bool {
    book.bytes == bytes && book.session.metadata().dirty
}

/// The workbook the document keeps, written as `format`; and what the file
/// does not say.
pub(crate) fn export(
    model: &CanvasModel,
    format: ExportFormat,
) -> Result<(Vec<u8>, Option<String>)> {
    let (mut book, _) = Workbook::of(model)?.ok_or_else(|| Error::invalid(NO_WORKBOOK))?;
    let edited = book.take_presets(model)? || book.session.metadata().dirty;
    let macros = book.session.has_macros();
    let delimiter = match format {
        ExportFormat::Csv => ",",
        ExportFormat::Tsv => "\t",
        _ => {
            if macros != (format == ExportFormat::Xlsm) {
                return Err(Error::invalid(if macros { HAS_MACROS } else { NO_MACROS }));
            }
            // Unedited, it is the file as it came.
            let bytes = if edited {
                book.session.save_as(format.as_str()).map_err(engine)?
            } else {
                book.bytes
            };
            return Ok((bytes, None));
        }
    };
    let sheet = book
        .first_sheet()
        .ok_or_else(|| Error::invalid(NO_WORKBOOK))?;
    // The mark tells Excel the encoding (sheet ADR 521).
    let options = CsvExportOptions {
        delimiter: delimiter.into(),
        bom: true,
        ..CsvExportOptions::default()
    };
    let text = book
        .session
        .export_csv(sheet.id, &options)
        .map_err(engine)?;
    let several = book.first_of_several();
    let note = several.map(|(first, others)| {
        format!("the file holds the sheet {first}, not the workbook's others ({others})")
    });
    Ok((text.into_bytes(), note))
}

/// Place what `choice` names of the spreadsheet `bytes` on a page, where the
/// frame `frame` with the box `at` stands, which it takes the place of. The
/// document keeps the workbook. One undo step.
pub(crate) fn place(
    session: &mut crate::session::DocSession,
    (bytes, name, locale): (&[u8], &str, Option<&str>),
    choice: Choice,
    (frame, page, at): (&str, paged_wire::PageId, [f32; 4]),
) -> Result<Placed> {
    use paged_canvas::channel::{MainToWorkerKind, Mutation};
    let mut book = Workbook::read(session.model()?, bytes, name, locale)?;
    let what = book.chosen(choice)?;
    let spot = Spot {
        page,
        frame: Some(at.map(f64::from)),
    };
    let model = session.model()?;
    let mark = model.last_applied_seq();
    let held = parts::read(model);
    let another = held.as_ref().is_none_or(|kept| kept.bytes != book.bytes);
    book.session.set_workbook(match &held {
        Some(kept) if !another => kept.number,
        _ => parts::next_number(model),
    });
    let held = held.filter(|_| another);
    let mut placing = place::plan(model, &book, &what, &spot)?;
    placing.also(Mutation::DeleteFrame {
        frame_id: frame.into(),
        with_story: false,
    });
    placing.apply(|batch| {
        let reply = session.send(MainToWorkerKind::Mutate(batch))?;
        crate::link::applied(reply, "place the workbook")
    })?;
    if let Some(threads) = threads::replaced(&mut book, session)? {
        mutate(session, vec![threads])?;
        session.group_since(mark)?;
    }
    placing.keep(session.model_mut()?, &book)?;
    threads::agree(session, &book.session)?;
    if let Some(held) = held {
        placing.notes.push(format!(
            "the document's workbook is now {}: what it shows of {} stays as it is until it is \
             relinked",
            book.name, held.name
        ));
    }
    Ok(Placed {
        items: placing.items(),
        notes: placing.notes,
    })
}
