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

//! Sheet ADR 538 — a spreadsheet opens as a document, is placed in one, and
//! is written back from it, on every surface that goes through the host.

use std::io::Write;
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};

use paged_canvas::channel::SceneTreeNode;
use paged_canvas::CanvasModel;
use paged_host::export::ExportFormat;
use paged_host::{
    App, AppOptions, ErrorKind, MadeFrom, Notice, NoticeSink, OpenOptions, PdfExportOptions,
    PlaceOptions,
};
use paged_host_api::DocHandle;
use paged_model::Table;
use sheet_file::page::binding::{Binding, Sizing, BINDING_KEY};
use sheet_file::page::content::PageContent;
use sheet_file::page::shapes::Stamp;
use sheet_file::session::SheetSession;

const WORKBOOK_PART: &str = "paged/media.paged.sheet/workbook.xlsx";

pub(super) fn workbook(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/sheet/corpus/xlsx-corpus")
        .join(name)
}

pub(super) fn app() -> App {
    App::new(AppOptions {
        notices: NoticeSink::Keep,
        assets: OpenOptions {
            no_system_fonts: true,
            ..OpenOptions::default()
        },
        ..AppOptions::default()
    })
}

pub(super) fn open(app: &mut App, file: &Path) -> DocHandle {
    app.open_file(file, &OpenOptions::default()).unwrap()
}

/// The tables of the document, with the text of their cells row by row.
pub(super) fn tables(model: &CanvasModel) -> Vec<Vec<Vec<String>>> {
    let stories = model.scene().stories.iter();
    let paragraphs = stories.flat_map(|s| &s.story.paragraphs);
    paragraphs
        .filter_map(|p| p.table.as_ref())
        .map(rows)
        .collect()
}

fn rows(t: &Table) -> Vec<Vec<String>> {
    let count = t.header_row_count + t.body_row_count + t.footer_row_count;
    let text = |row, col| {
        let name = format!("{col}:{row}");
        let cell = t.cells.iter().find(|c| c.name.as_ref() == Some(&name));
        let paragraphs = cell.into_iter().flat_map(|c| &c.paragraphs);
        paragraphs
            .flat_map(|p| p.runs.iter().map(|r| r.text.as_str()))
            .collect::<String>()
    };
    (0..count)
        .map(|r| (0..t.column_count).map(|c| text(r, c)).collect())
        .collect()
}

pub(super) fn notices(app: &mut App, doc: DocHandle) -> Vec<String> {
    let said = app.session(doc).unwrap().take_notices();
    said.iter().map(Notice::to_string).collect()
}

/// A document with one graphic frame on its page, and the frame's address.
fn with_frame(app: &mut App, bounds: [f32; 4]) -> (DocHandle, String) {
    let doc = app.create_document(&Default::default()).unwrap();
    let frame = add_frame(app, doc, bounds);
    (doc, frame)
}

/// A graphic frame on the first page, by its address.
pub(super) fn add_frame(app: &mut App, doc: DocHandle, bounds: [f32; 4]) -> String {
    let model = app.session(doc).unwrap().model_mut().unwrap();
    let op = serde_json::json!({
        "op": "insertFrame",
        "args": { "pageId": model.pages()[0].self_id, "bounds": bounds }
    });
    let made = model.apply_mutation(&serde_json::from_value(op).unwrap());
    let id = made.unwrap().created_id.unwrap().raw_id().to_string();
    format!("rectangle:{id}")
}

/// What the page items of the document say they show, sorted.
pub(super) fn bindings(model: &CanvasModel) -> Vec<String> {
    let mut items = model.scene_tree();
    let mut out = Vec::new();
    while let Some(item) = items.pop() {
        items.extend(item.children);
        let data = item.plugin_metadata.into_iter().flatten();
        out.extend(data.filter(|m| m.key == BINDING_KEY).map(|m| m.value));
    }
    out.sort();
    out
}

fn export(app: &mut App, doc: DocHandle, format: ExportFormat) -> paged_host::Result<Vec<u8>> {
    app.export_bytes(doc, format, &PdfExportOptions::default())
}

#[test]
fn a_workbook_opens_by_its_content_and_is_written_back() {
    let dir = tempfile::tempdir().unwrap();
    // The name says nothing.
    let file = dir.path().join("Quarterly numbers.bin");
    std::fs::copy(workbook("09-chart.xlsx"), &file).unwrap();
    let source = std::fs::read(&file).unwrap();

    let mut app = app();
    let doc = open(&mut app, &file);
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::File);
    assert!(!app.modified(doc).unwrap());
    let e = app.save_file(doc, None, false).unwrap_err();
    assert!(e.to_string().starts_with("Quarterly numbers has no file"));

    let model = app.session(doc).unwrap().model().unwrap();
    let shown = tables(model);
    assert_eq!(shown.len(), 1);
    assert_eq!((shown[0].len(), shown[0][0].len()), (4, 2));
    // The document keeps the file itself, where the editor reads it.
    assert!(model.get_paged_part(WORKBOOK_PART).unwrap() == source);

    let own = dir.path().join("numbers.paged");
    app.save_file(doc, Some(&own), false).unwrap();
    let again = open(&mut app, &own);
    for doc in [doc, again] {
        let back = export(&mut app, doc, ExportFormat::Xlsx).unwrap();
        assert!(back == source, "unedited, it is written as it came");
    }
}

/// The document is the editor's: its table is found and refreshed there by
/// what its frame says of it and the content kept under that hash.
/// `CELL("filename")` answers this name, and the editor's panel shows it.
#[test]
fn a_workbook_under_another_kind_s_name_is_called_by_what_it_is() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = std::fs::read(workbook("02-formulas.xlsx")).unwrap();
    for (file, called) in [
        ("report.paged", "report.xlsx"),
        ("report", "report.xlsx"),
        ("Report 3.XLSX", "Report 3.XLSX"),
        ("report.xlsm", "report.xlsm"),
    ] {
        let path = dir.path().join(file);
        std::fs::write(&path, &bytes).unwrap();
        let mut app = app();
        let doc = open(&mut app, &path);
        let model = app.session(doc).unwrap().model().unwrap();
        let name = model.paged_part("paged/media.paged.sheet/workbook.name");
        assert_eq!(name, Some(called.as_bytes()), "{file}");
    }
}

#[test]
fn a_placed_table_says_what_it_shows() {
    let mut app = app();
    let doc = open(&mut app, &workbook("02-formulas.xlsx"));
    let model = app.session(doc).unwrap().model().unwrap();
    let said = bindings(model);
    assert_eq!(said.len(), 1);
    let binding = Binding::parse(&said[0]).unwrap();
    assert_eq!(
        (binding.sheet.as_str(), binding.range.as_str()),
        ("Sheet1", "A1:B3")
    );
    assert_eq!(binding.sizing, Sizing::Window);
    let hash = binding.table.unwrap().hash;
    let kept = model
        .get_paged_part(&format!("paged/media.paged.sheet/placements/{hash}.json"))
        .unwrap();
    let session = SheetSession::load_xlsx(&std::fs::read(workbook("02-formulas.xlsx")).unwrap());
    let now = session
        .unwrap()
        .placed_range(0, "A1:B3", Sizing::Window, Default::default());
    assert_eq!(PageContent::recall(&kept, &hash), Some(now.unwrap()));
}

/// The rows of a sheet longer than a page.
fn long_list() -> String {
    let rows = (1..=150).map(|n| format!("{n}\titem {n}\n"));
    std::iter::once("no\tname\n".to_string())
        .chain(rows)
        .collect()
}

/// The sheet bundle's tests open these documents in the editor
/// (`test/headless/native-document.headless.test.ts`): they are what this
/// host makes. `PAGED_UPDATE_GOLDEN=1` writes them.
#[test]
fn the_documents_the_editor_s_tests_open_are_current() {
    let dir = tempfile::tempdir().unwrap();
    let list = dir.path().join("list.tsv");
    std::fs::write(&list, long_list()).unwrap();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/sheet/packages/sheet-bundle/test/fixtures");
    let mut app = app();

    let charted = open(&mut app, &workbook("annual-charts.xlsx"));
    let frame = add_frame(&mut app, charted, [300.0, 72.0, 500.0, 472.0]);
    let chart = PlaceOptions {
        chart: NonZeroU32::new(1),
        ..PlaceOptions::default()
    };
    app.place_file(charted, &frame, &workbook("annual-charts.xlsx"), &chart)
        .unwrap();
    let listed = open(&mut app, &list);
    // Written to by a script, with bars and icons drawn over its cells.
    let edited = open(&mut app, &workbook("08-condfmt.xlsx"));
    app.activate(Some(edited));
    let write = r#"await paged.batch([{ op: "set", path: "value", value: "5",
        address: "plugin:media.paged.sheet/cell/Sheet1!D2" }]);"#;
    let ran = app.run_script(write, Default::default());
    assert_eq!(ran.error, None);

    for (doc, name) in [
        (edited, "native-edited.paged"),
        (charted, "native-chart.paged"),
        (listed, "native-list.paged"),
    ] {
        let file = fixtures.join(name);
        if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
            std::fs::create_dir_all(&fixtures).unwrap();
            app.save_file(doc, Some(&file), false).unwrap();
        }
        let kept = open(&mut app, &file);
        let mut said = [doc, kept].map(|doc| {
            let model = app.session(doc).unwrap().model().unwrap();
            let own = model.list_paged_parts("paged/media.paged.sheet/");
            let own = own.into_iter().map(|p| (model.get_paged_part(&p), p));
            let own = own.collect::<Vec<_>>();
            (bindings(model), own, tables(model))
        });
        said.iter_mut().for_each(|(_, own, _)| own.sort());
        assert!(said[0] == said[1], "{name} is not what the host makes now");
    }
}

#[test]
fn a_template_opens_as_a_new_workbook() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("invoice.xltx");
    let source = std::fs::read(workbook("01-minimal.xlsx")).unwrap();
    let mut session = SheetSession::load_xlsx(&source).unwrap();
    std::fs::write(&file, session.save_as("xltx").unwrap()).unwrap();
    let mut app = app();
    let doc = open(&mut app, &file);
    assert_eq!(app.session(doc).unwrap().made_from(), MadeFrom::Template);
    let back = export(&mut app, doc, ExportFormat::Xlsx).unwrap();
    assert_eq!(
        SheetSession::load_xlsx(&back).unwrap().workbook_kind(),
        "xlsx"
    );
}

#[test]
fn the_other_sheets_are_said_and_kept() {
    let mut app = app();
    let doc = open(&mut app, &workbook("06-multisheet-1904.xlsx"));
    let said = notices(&mut app, doc);
    assert_eq!(
        said,
        ["xlsx: the pages show the sheet Summary; the document keeps the workbook's others (Data, Notes)"]
    );
    export(&mut app, doc, ExportFormat::Csv).unwrap();
    assert_eq!(
        notices(&mut app, doc),
        ["csv: the file holds the sheet Summary, not the workbook's others (Data, Notes)"]
    );
}

/// The editor's rule too (`firstSheet`, sheet-bundle).
#[test]
fn a_hidden_first_sheet_is_not_the_one_on_the_pages() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("hidden.xlsx");
    let source = std::fs::read(workbook("16-structure.xlsx")).unwrap();
    let mut session = SheetSession::load_xlsx(&source).unwrap();
    session.set_sheet_state(0, "hidden").unwrap();
    std::fs::write(&file, session.save_as("xlsx").unwrap()).unwrap();
    let mut app = app();
    let doc = open(&mut app, &file);
    let said = notices(&mut app, doc);
    assert!(
        said[0].contains("the pages show the sheet Report"),
        "{said:?}"
    );
}

#[test]
fn columns_past_the_edge_of_the_page_are_said() {
    let mut app = app();
    let doc = open(&mut app, &workbook("20-condfmt-all.xlsx"));
    assert_eq!(
        notices(&mut app, doc),
        ["xlsx: the table is wider than its page: the columns from J on are cut off at the edge"]
    );
}

#[test]
fn a_csv_opens_by_its_name_in_the_language_it_shows_or_the_one_asked_for() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("prices.csv");
    let prices = "name;price\r\nL\u{fc}ster;1.234,50\r\n";
    std::fs::write(&file, prices).unwrap();
    let english = OpenOptions {
        csv_locale: Some("en-US".into()),
        ..OpenOptions::default()
    };
    let mut app = app();
    let read = |app: &mut App, options: &OpenOptions| {
        let doc = app.open_file(&file, options).unwrap();
        let raw = app.session(doc).unwrap().model().unwrap();
        let kept = raw.get_paged_part(WORKBOOK_PART).unwrap();
        let session = SheetSession::load_xlsx(&kept).unwrap();
        (session.get_cell_input(0, 1, 1), doc)
    };
    assert_eq!(read(&mut app, &OpenOptions::default()).0, "1234.5");
    let (text, doc) = read(&mut app, &english);
    assert_eq!(text, "1.234,50");

    let model = app.session(doc).unwrap().model().unwrap();
    assert_eq!(tables(model)[0][1], ["L\u{fc}ster", "1.234,50"]);
    let out = export(&mut app, doc, ExportFormat::Tsv).unwrap();
    assert_eq!(
        out,
        "\u{feff}name\tprice\r\nL\u{fc}ster\t1.234,50\r\n".as_bytes()
    );

    // In the encodings a spreadsheet writes.
    let latin = prices.chars().map(|c| c as u8).collect::<Vec<_>>();
    let units = [0xFEFF].into_iter().chain(prices.encode_utf16());
    let utf16 = units.flat_map(u16::to_le_bytes).collect::<Vec<_>>();
    for bytes in [latin, utf16] {
        std::fs::write(&file, bytes).unwrap();
        let (price, doc) = read(&mut app, &OpenOptions::default());
        assert_eq!(price, "1234.5");
        let model = app.session(doc).unwrap().model().unwrap();
        assert_eq!(tables(model)[0][1][0], "L\u{fc}ster");
    }

    // The same text under another name is no table.
    let other = dir.path().join("prices.txt");
    std::fs::copy(&file, &other).unwrap();
    assert!(app.open_file(&other, &OpenOptions::default()).is_err());
}

#[test]
fn the_shapes_of_a_sheet_are_on_its_page() {
    let file = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/sheet/packages/sheet-bundle/test/fixtures/shapes.xlsx");
    let mut app = app();
    let doc = open(&mut app, &file);
    let model = app.session(doc).unwrap().model().unwrap();
    let shapes = shapes_shown(model.scene_tree());
    assert_eq!(shapes.len(), 4, "{shapes:?}");
}

/// The shapes the items of the document say they show.
fn shapes_shown(nodes: Vec<SceneTreeNode>) -> Vec<String> {
    let mut ids = Vec::new();
    for n in nodes {
        let labels = n.plugin_metadata.into_iter().flatten();
        let ours = labels.filter(|m| m.key == BINDING_KEY);
        ids.extend(ours.filter_map(|m| Some(Stamp::parse(&m.value)?.id)));
        ids.extend(shapes_shown(n.children));
    }
    ids
}

#[test]
fn a_table_longer_than_its_page_goes_on_over_pages() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("list.tsv");
    std::fs::write(&file, long_list()).unwrap();
    let mut app = app();
    let doc = open(&mut app, &file);
    let model = app.session(doc).unwrap().model().unwrap();
    assert!(model.page_count() >= 3, "{} pages", model.page_count());
    assert_eq!(tables(model)[0].len(), 151);
    assert_eq!(tables(model)[0][150], ["150", "item 150"]);
}

#[test]
fn an_open_document_spreadsheet_opens() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("sums.ods");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&file).unwrap());
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut part = |name: &str, body: &str| {
        zip.start_file(name, stored).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    };
    part("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
    part(
        "content.xml",
        r#"<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="T"><table:table-row><table:table-cell office:value-type="string"><text:p>a</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"#,
    );
    zip.finish().unwrap();
    let mut app = app();
    let doc = open(&mut app, &file);
    let model = app.session(doc).unwrap().model().unwrap();
    assert_eq!(tables(model), [[["a", "7"]]]);
    export(&mut app, doc, ExportFormat::Xlsx).unwrap();
}

#[test]
fn cells_are_placed_in_a_frame_s_place() {
    let mut app = app();
    let (doc, frame) = with_frame(&mut app, [100.0, 50.0, 400.0, 350.0]);
    let file = workbook("16-structure.xlsx");
    let options = PlaceOptions {
        sheet: Some("data".into()),
        range: Some("A1:C3".into()),
        ..PlaceOptions::default()
    };
    let placed = app.place_file(doc, &frame, &file, &options).unwrap();
    assert_eq!(placed.report()["kind"], "workbook");
    let model = app.session(doc).unwrap().model_mut().unwrap();
    assert_eq!((tables(model)[0].len(), tables(model)[0][0].len()), (3, 3));
    let spread = &model.scene().spreads[0].spread;
    assert!(spread.rectangles.is_empty(), "the frame is replaced");
    let b = spread.text_frames[0].bounds;
    assert_eq!((b.top, b.left), (100.0, 50.0));
    assert!(model.get_paged_part(WORKBOOK_PART).is_some());

    // One undo step.
    model.undo().unwrap();
    assert!(tables(model).is_empty());
    assert_eq!(model.scene().spreads[0].spread.rectangles.len(), 1);

    // Another workbook takes the place of the one the document keeps.
    let other = PlaceOptions::default();
    let placed = app
        .place_file(doc, &frame, &workbook("02-formulas.xlsx"), &other)
        .unwrap();
    assert_eq!(
        placed.report()["notes"][0],
        "the document's workbook is now 02-formulas.xlsx: what it shows of 16-structure.xlsx \
         stays as it is until it is relinked"
    );
}

#[test]
fn a_chart_is_drawn_as_large_as_the_frame_it_replaces() {
    let mut app = app();
    let (doc, frame) = with_frame(&mut app, [100.0, 50.0, 300.0, 450.0]);
    let options = PlaceOptions {
        sheet: Some("Charts".into()),
        chart: NonZeroU32::new(2),
        ..PlaceOptions::default()
    };
    let file = workbook("annual-charts.xlsx");
    app.place_file(doc, &frame, &file, &options).unwrap();
    let model = app.session(doc).unwrap().model().unwrap();
    let spread = &model.scene().spreads[0].spread;
    assert_eq!(spread.groups.len(), 1);
    assert!(spread.rectangles.is_empty());
    let group = paged_wire::ElementId::Group(spread.groups[0].self_id.clone().unwrap());
    let drawn = &model.element_geometry(&[group])[0];
    let [t, l, b, r] = drawn.bounds;
    assert!(t >= 99.0 && l >= 49.0 && b <= 301.0 && r <= 451.0);
    assert!(
        r - l > 300.0 && b - t > 150.0,
        "it fills the frame: {drawn:?}"
    );
}

#[test]
fn what_a_workbook_does_not_have_is_refused() {
    let mut app = app();
    let (doc, frame) = with_frame(&mut app, [100.0, 50.0, 300.0, 450.0]);
    let mut refused = |file: &Path, options: PlaceOptions| {
        let e = app.place_file(doc, &frame, file, &options).err().unwrap();
        assert_eq!(e.kind(), ErrorKind::Invalid, "{e}");
        let model = app.session(doc).unwrap().model().unwrap();
        assert!(model.get_paged_part(WORKBOOK_PART).is_none());
        e.to_string()
    };
    let named = |sheet: &str| PlaceOptions {
        sheet: Some(sheet.into()),
        ..PlaceOptions::default()
    };
    let (two, one) = (workbook("16-structure.xlsx"), workbook("02-formulas.xlsx"));
    assert_eq!(
        refused(&two, named("Costs")),
        "16-structure.xlsx has no sheet \"Costs\" (Data, Report)"
    );
    let chart = PlaceOptions {
        chart: NonZeroU32::new(1),
        ..PlaceOptions::default()
    };
    assert_eq!(
        refused(&one, chart),
        "02-formulas.xlsx has no chart 1: it has 0"
    );
    let cells = PlaceOptions {
        range: Some("not cells".into()),
        ..PlaceOptions::default()
    };
    refused(&one, cells);
    let deck = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/doc/packages/doc-bundle/test/fixtures/structure.docx");
    assert!(refused(&deck, named("Data")).contains("has no sheets to choose from"));
}

#[test]
fn only_a_document_with_a_workbook_is_written_as_one() {
    let mut app = app();
    let doc = app.create_document(&Default::default()).unwrap();
    let e = export(&mut app, doc, ExportFormat::Csv).unwrap_err();
    assert_eq!(e.kind(), ErrorKind::Invalid);
    assert!(e.to_string().contains("no workbook to write"), "{e}");
    let doc = open(&mut app, &workbook("01-minimal.xlsx"));
    let e = export(&mut app, doc, ExportFormat::Xlsm).unwrap_err();
    assert!(e.to_string().contains("write it as .xlsx"), "{e}");
}
