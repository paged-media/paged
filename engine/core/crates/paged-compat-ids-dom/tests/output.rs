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

//! Engine ADR 1359 — image export (`ExportFormat.JPG` and `PNG_FORMAT`
//! with the session's image preferences), the document presets, the
//! document's setup, `doScript` and UXP's `storage` and `os`, on paged's
//! application host (it renders images; the test host does not). The
//! pixel sizes are InDesign 20.0.1's, measured.

use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{
    run, IdsError, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest,
};
use paged_host_api::VPath;

fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The application host on a sandbox holding the template at
/// `/in/basic.idml` and an empty `/out`.
fn host() -> (tempfile::TempDir, paged_host::App) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    std::fs::create_dir_all(dir.path().join("out")).unwrap();
    std::fs::copy(
        engine().join("corpus/ids-scripts/templates/basic.idml"),
        dir.path().join("in/basic.idml"),
    )
    .unwrap();
    let app = paged_host::App::new(paged_host::AppOptions {
        mounts: vec![paged_host::Mount {
            at: VPath::root(),
            dir: dir.path().to_path_buf(),
            writable: true,
        }],
        assets: paged_host::OpenOptions {
            fonts: vec![engine().join("corpus/fonts/OpenSans.ttf")],
            ..paged_host::OpenOptions::default()
        },
        notices: paged_host::NoticeSink::Keep,
        console: paged_host::ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    (dir, app)
}

fn script(host: &mut paged_host::App, language: Language, source: &str) -> RunOutcome {
    run(
        host,
        RunRequest {
            language,
            source: source.to_string(),
            origin: Origin::Text,
            args: Vec::new(),
            budget: RunBudget::default(),
        },
    )
}

fn text(out: &RunOutcome, source: &str) -> String {
    assert!(out.error.is_none(), "{source}: {:?}", out.error);
    match &out.result {
        IdsValue::String(s) => s.clone(),
        other => format!("{other:?}"),
    }
}

fn ok(host: &mut paged_host::App, source: &str) -> String {
    let out = script(host, Language::ExtendScript, source);
    text(&out, source)
}

fn err(host: &mut paged_host::App, source: &str) -> IdsError {
    let out = script(host, Language::ExtendScript, source);
    out.error
        .unwrap_or_else(|| panic!("{source}: no error, result {:?}", out.result))
}

/// A PNG's or a JPEG's pixel size, from its header.
fn pixels(path: &Path) -> (u32, u32) {
    let b = std::fs::read(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    if b.starts_with(b"\x89PNG") {
        let n = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
        return (n(16), n(20));
    }
    let mut i = 2;
    while i + 9 < b.len() {
        let marker = b[i + 1];
        let len = usize::from(b[i + 2]) << 8 | usize::from(b[i + 3]);
        if matches!(marker, 0xC0..=0xC3) {
            let n = |j: usize| u32::from(b[j]) << 8 | u32::from(b[j + 1]);
            return (n(i + 7), n(i + 5));
        }
        i += 2 + len;
    }
    panic!("{}: no image header", path.display())
}

const OPEN: &str = "var doc = app.open(File('/in/basic.idml'), false);\n";

#[test]
fn a_page_exports_at_indesigns_pixel_sizes() {
    let (dir, mut host) = host();
    // basic.idml's pages are A4: InDesign writes 595 × 842 at 72 ppi,
    // 1240 × 1754 at 150, 2480 × 3508 at 300 (the nearest whole pixel).
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}var p = app.jpegExportPreferences;
             p.jpegExportRange = ExportRangeOrAllPages.EXPORT_RANGE; p.pageString = '2';
             var r = [];
             for (var i = 0, d = [72, 150, 300]; i < d.length; i++) {{
               p.exportResolution = d[i];
               doc.exportFile(ExportFormat.JPG, File('/out/a' + d[i] + '.jpg'));
             }}
             app.pngExportPreferences.exportResolution = 150;
             doc.exportFile(ExportFormat.PNG_FORMAT, File('/out/b.png'));
             doc.close(SaveOptions.NO);
             [p.exportResolution, p.jpegQuality, app.pngExportPreferences.pngQuality].join(' ')"
        ),
    );
    assert_eq!(out, "300 MAXIMUM MEDIUM");
    let o = dir.path().join("out");
    assert_eq!(pixels(&o.join("a72.jpg")), (595, 842));
    assert_eq!(pixels(&o.join("a150.jpg")), (1240, 1754));
    assert_eq!(pixels(&o.join("a300.jpg")), (2480, 3508));
    assert_eq!(pixels(&o.join("b.png")), (1240, 1754));
}

#[test]
fn a_range_writes_one_file_a_page_named_as_indesign_names_them() {
    let (dir, mut host) = host();
    ok(
        &mut host,
        &format!(
            "{OPEN}doc.exportFile(ExportFormat.PNG_FORMAT, File('/out/all.png'));
             doc.exportFile(ExportFormat.JPG, File('/out/noext'));
             doc.close(SaveOptions.NO); 1"
        ),
    );
    let mut names: Vec<String> = std::fs::read_dir(dir.path().join("out"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["all.png", "all2.png", "noext.jpg", "noext2.jpg"]);
    assert_eq!(pixels(&dir.path().join("out/all2.png")), (595, 842));
}

#[test]
fn a_spread_exports_as_one_image() {
    let (dir, mut host) = host();
    // Three 400 × 600 pt facing pages: the second spread is 800 pt wide;
    // InDesign writes 800 × 600 at 72 ppi, 1667 × 1250 at 150, 3333 × 2500
    // at 300.
    ok(
        &mut host,
        "var doc = app.documents.add(false);
         doc.documentPreferences.pageWidth = 400; doc.documentPreferences.pageHeight = 600;
         doc.documentPreferences.pagesPerDocument = 3;
         var p = app.pngExportPreferences;
         p.exportingSpread = true; p.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
         p.pageString = '2';
         for (var i = 0, d = [72, 150, 300]; i < d.length; i++) {
           p.exportResolution = d[i];
           doc.exportFile(ExportFormat.PNG_FORMAT, File('/out/s' + d[i] + '.png'));
         }
         p.pageString = '1'; p.exportingSpread = false; p.exportResolution = 150;
         doc.exportFile(ExportFormat.PNG_FORMAT, File('/out/page.png'));
         doc.close(SaveOptions.NO); 1",
    );
    let o = dir.path().join("out");
    assert_eq!(pixels(&o.join("s72.png")), (800, 600));
    assert_eq!(pixels(&o.join("s150.png")), (1667, 1250));
    assert_eq!(pixels(&o.join("s300.png")), (3333, 2500));
    assert_eq!(pixels(&o.join("page.png")), (833, 1250));
}

#[test]
fn what_paged_cannot_render_is_refused_and_counted() {
    for (set, code) in [
        (
            "app.jpegExportPreferences.jpegColorSpace = JpegColorSpaceEnum.CMYK",
            "image-cmyk",
        ),
        (
            "app.jpegExportPreferences.antiAlias = false",
            "image-no-antialias",
        ),
        (
            "app.jpegExportPreferences.jpegRenderingStyle = JPEGOptionsFormat.PROGRESSIVE_ENCODING",
            "jpeg-progressive",
        ),
        (
            "app.jpegExportPreferences.simulateOverprint = true",
            "image-overprint",
        ),
    ] {
        // The preferences last the session: a fresh one each.
        let (_dir, mut host) = host();
        let out = script(
            &mut host,
            Language::ExtendScript,
            &format!("{OPEN}{set}; doc.exportFile(ExportFormat.JPG, File('/out/x.jpg'))"),
        );
        let e = out.error.expect("refused");
        assert_eq!(e.number, 55, "{set}");
        assert_eq!(out.unsupported[0].code, code, "{set}");
    }
    let (_dir, mut host) = host();
    // The resolution is checked when it is set, as InDesign checks it.
    let e = err(
        &mut host,
        "app.pngExportPreferences.exportResolution = 2401",
    );
    assert_eq!(e.number, 30477);
    assert!(e.message.contains("Real (1 - 2400)"), "{}", e.message);
    // A page string that names no page.
    let e = err(
        &mut host,
        &format!(
            "{OPEN}app.pngExportPreferences.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
             app.pngExportPreferences.pageString = '9';
             doc.exportFile(ExportFormat.PNG_FORMAT, File('/out/x.png'))"
        ),
    );
    assert_eq!(e.number, 30481);
}

#[test]
fn the_built_in_preset_and_a_session_preset_make_documents() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var d = app.documentPresets.item('[Standard]');
             [app.documentPresets.length, d.name, d.isValid, d.pageSize, d.pageOrientation,
              Math.round(d.pageWidth), Math.round(d.pageHeight), d.facingPages, d.top,
              d.columnGutter, d.documentBleedUniformSize, d.documentSlugUniformSize,
              app.documentPresets.item('[Default]').name, app.documentPresets.item('x').isValid].join(' ')"
        ),
        "1 [Default] true A4 PORTRAIT 595 842 true 36 12 true false [Default] false"
    );
    assert_eq!(
        ok(
            &mut host,
            "var p = app.documentPresets.add({name: 'p4', pageWidth: 400, pageHeight: 600,
                 facingPages: false, pagesPerDocument: 3, top: 20, documentBleedTopOffset: 9});
             var a = [p.pageSize, p.pageOrientation, p.documentBleedOutsideOrRightOffset];
             p.pageOrientation = PageOrientation.LANDSCAPE;
             a.push(p.pageWidth, p.pageHeight);
             p.pageOrientation = PageOrientation.PORTRAIT;
             var doc = app.documents.add(false, p);
             var dp = doc.documentPreferences;
             a.push(dp.pageWidth, dp.pageHeight, dp.facingPages, doc.pages.length,
                    doc.pages[0].marginPreferences.top, dp.documentBleedBottomOffset);
             doc.close(SaveOptions.NO);
             var byName = app.documents.add(false, 'p4');
             a.push(byName.pages.length);
             byName.close(SaveOptions.NO);
             p.remove();
             a.push(app.documentPresets.length);
             a.join(' ')"
        ),
        "Custom PORTRAIT 9 600 400 400 600 false 3 20 9 3 1"
    );
    let e = err(
        &mut host,
        "app.documentPresets.add({name: 'twice'}); app.documentPresets.add({name: 'twice'})",
    );
    assert_eq!(e.number, 30619);
    let out = script(
        &mut host,
        Language::ExtendScript,
        "app.documentPresets.item(0).remove()",
    );
    assert_eq!(out.unsupported[0].code, "built-in-preset");
}

#[test]
fn the_application_preferences_feed_a_plain_add() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var a = [app.documentPreferences.toSpecifier(), Math.round(app.documentPreferences.pageHeight)];
             app.documentPreferences.pageWidth = 300; app.marginPreferences.top = 10;
             var doc = app.documents.add(false);
             a.push(doc.documentPreferences.pageWidth, doc.pages[0].marginPreferences.top,
                    doc.documentPreferences.facingPages);
             doc.close(SaveOptions.NO);
             app.documentPreferences.pageWidth = 595.275590551; app.marginPreferences.top = 36;
             a.join(' ')"
        ),
        "/@document-preferences 842 300 10 true"
    );
    // With properties, InDesign makes the document from the application's
    // preferences: the preset is not read.
    assert_eq!(
        ok(
            &mut host,
            "var p = app.documentPresets.add({name: 'tall', pageHeight: 900});
             var doc = app.documents.add(false, p, {documentPreferences: {pageWidth: 500}});
             var a = [doc.documentPreferences.pageWidth, Math.round(doc.documentPreferences.pageHeight)];
             doc.close(SaveOptions.NO); p.remove(); a.join(' ')"
        ),
        "500 842"
    );
}

#[test]
fn the_document_setup_resizes_and_numbers_pages() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var doc = app.documents.add(false);
             var dp = doc.documentPreferences;
             dp.pageWidth = 400; dp.pageHeight = 600; dp.pagesPerDocument = 3;
             var b = [];
             for (var i = 0; i < doc.pages.length; i++) b.push(doc.pages[i].bounds.join(','));
             dp.pageOrientation = PageOrientation.LANDSCAPE;
             var a = [b.join('|'), dp.pageWidth, dp.pageHeight];
             dp.startPageNumber = 5;
             a.push(dp.startPageNumber, doc.pages[0].name, doc.pages[1].name);
             a.push(dp.overprintBlack); dp.overprintBlack = false; a.push(dp.overprintBlack);
             a.push(dp.documentBleedUniformSize);
             dp.documentBleedTopOffset = 9;
             a.push(dp.documentBleedInsideOrLeftOffset);
             dp.documentBleedUniformSize = false; dp.documentBleedTopOffset = 3;
             a.push(dp.documentBleedBottomOffset, dp.intent);
             doc.close(SaveOptions.NO);
             a.join(' ')"
        ),
        "0,0,600,400|0,0,600,400|0,400,600,800 600 400 5 5 6 true false true 9 9 PRINT_INTENT"
    );
    let e = err(
        &mut host,
        "var doc = app.documents.add(false); doc.documentPreferences.pageWidth = 20000",
    );
    assert_eq!(e.number, 30481);
    let out = script(
        &mut host,
        Language::ExtendScript,
        "var doc = app.documents.add(false); doc.documentPreferences.intent = DocumentIntentOptions.WEB_INTENT",
    );
    assert_eq!(out.unsupported[0].code, "document-intent");
}

#[test]
fn do_script_runs_functions_text_and_files_as_indesign_does() {
    let (dir, mut host) = host();
    std::fs::write(dir.path().join("in/s.jsx"), "'file ' + arguments.length").unwrap();
    assert_eq!(
        ok(
            &mut host,
            "var a = [];
             a.push(app.doScript(function (x, y) { return String(x) + String(y); },
                                 ScriptLanguage.JAVASCRIPT, [2, 3]));
             a.push(app.doScript('typeof arguments + arguments.length', ScriptLanguage.JAVASCRIPT, [1]));
             a.push(app.doScript(File('/in/s.jsx'), ScriptLanguage.JAVASCRIPT, [1, 2]));
             a.push(app.doScript('1', undefined, undefined, UndoModes.ENTIRE_SCRIPT, 'one step'));
             a.push(app.doScript('2', undefined, undefined, UndoModes.FAST_ENTIRE_SCRIPT));
             a.join(' ')"
        ),
        "2,3undefined object1 file 1 1 2"
    );
    let e = err(
        &mut host,
        "app.doScript('1', ScriptLanguage.JAVASCRIPT, [], 12)",
    );
    assert_eq!(e.number, 30477);
    assert!(e.message.contains("UndoModes enumerator"), "{}", e.message);
    let e = err(&mut host, "app.doScript('1', 12)");
    assert_eq!(e.number, 30477);
    assert!(
        e.message.contains("ScriptLanguage enumerator"),
        "{}",
        e.message
    );
    for language in ["APPLESCRIPT_LANGUAGE", "VISUAL_BASIC"] {
        let out = script(
            &mut host,
            Language::ExtendScript,
            &format!("app.doScript('1', ScriptLanguage.{language})"),
        );
        assert_eq!(out.error.expect("refused").number, 55);
        assert_eq!(out.unsupported[0].code, "script-language");
    }
    assert_eq!(
        err(&mut host, "app.doScript(File('/in/nope.jsx'))").number,
        48
    );
}

#[test]
fn uxp_storage_works_in_the_sandbox_and_promises_settle() {
    let (dir, mut host) = host();
    let source = "const { storage, script } = require('uxp');
        const fs = storage.localFileSystem;
        const os = require('os');
        const out = await fs.getEntryWithUrl('file:/out');
        const f = await out.createFile('note.txt', { overwrite: true });
        await f.write('hello');
        await f.write(' world', { append: true });
        const back = await (await out.getEntry('note.txt')).read();
        const bin = await f.read({ format: storage.formats.binary });
        const sub = await out.createFolder('sub');
        const names = (await out.getEntries()).map((e) => e.name + (e.isFolder ? '/' : '')).sort();
        const tmp = await fs.getTemporaryFolder();
        let refused = '';
        try { require('fs2'); } catch (e) { refused = e.message; }
        let picker = '';
        await fs.getFileForOpening().catch((e) => { picker = e.number; });
        script.setResult([back, bin.byteLength, f.nativePath, f.url, names.join(','),
            sub.isFolder, tmp.nativePath, os.homedir(), os.tmpdir(), JSON.stringify(os.EOL),
            require('uxp') === require('uxp'), refused.slice(0, 23), picker].join(' '));";
    let out = script(&mut host, Language::Uxp, source);
    assert_eq!(
        text(&out, source),
        "hello world 11 /out/note.txt file:///out/note.txt note.txt,sub/ true /tmp /home/user \
         /tmp \"\\n\" true Module not found: \"fs2\" 55"
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("out/note.txt")).unwrap(),
        "hello world"
    );
    // A rejection nobody catches is the run's error.
    let out = script(
        &mut host,
        Language::Uxp,
        "await require('uxp').storage.localFileSystem.getEntryWithUrl('file:/none');",
    );
    assert!(out.error.is_some());
}

#[test]
fn a_resized_document_keeps_its_new_size_for_new_pages() {
    // Engine ADR 1378 — resizing the pages moves the size new pages take
    // (`<DocumentPreference PageWidth PageHeight>`) with them.
    use paged_host_api::DocumentHost;
    let (_dir, mut host) = host();
    ok(
        &mut host,
        "var doc = app.documents.add(false);
         doc.documentPreferences.pageWidth = 400; doc.documentPreferences.pageHeight = 600;
         doc.exportFile(ExportFormat.INDESIGN_MARKUP, File('/out/r.idml'));
         doc.close(SaveOptions.NO); 1",
    );
    let doc = host
        .open(&VPath::parse("/out/r.idml").unwrap(), &Default::default())
        .expect("the IDML opens");
    let pref = &host
        .model(doc)
        .unwrap()
        .scene()
        .designmap
        .document_preference;
    assert_eq!(
        (pref.page_width, pref.page_height),
        (Some(400.0), Some(600.0))
    );
}

/// Engine ADR 1373 — placed graphics: a document's, front first, each of its
/// link's kind with its frame; a frame's one graphic (a `Graphic`, its own
/// class through `getElements`); a link's graphic; `place` answers the
/// graphic; `app.pdfPlacePreferences`; a PDF's page read only (as InDesign
/// 20.0.1 answers the `graphics` case).
#[test]
fn graphics_are_the_pictures_their_frames_show() {
    let dir = tempfile::tempdir().unwrap();
    let cases = engine().join("corpus/ids-scripts");
    std::fs::create_dir_all(dir.path().join("in/Links")).unwrap();
    std::fs::copy(
        cases.join("templates/links-fonts/links-fonts.idml"),
        dir.path().join("in/links-fonts.idml"),
    )
    .unwrap();
    for f in std::fs::read_dir(cases.join("templates/links-fonts/Links")).unwrap() {
        let f = f.unwrap();
        std::fs::copy(f.path(), dir.path().join("in/Links").join(f.file_name())).unwrap();
    }
    std::fs::copy(
        cases.join("place-fit/input/pattern.png"),
        dir.path().join("in/pattern.png"),
    )
    .unwrap();
    let mut host = paged_host::App::new(paged_host::AppOptions {
        mounts: vec![paged_host::Mount {
            at: VPath::root(),
            dir: dir.path().to_path_buf(),
            writable: true,
        }],
        assets: paged_host::OpenOptions::default(),
        notices: paged_host::NoticeSink::Keep,
        console: paged_host::ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let open = "var doc = app.open(File('/in/links-fonts.idml'), false);\n";
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{open}var all = doc.allGraphics, rows = [];
                for (var i = 0; i < all.length; i++) {{
                    var g = all[i];
                    rows.push([g.constructor.name, g.itemLink.name, g.imageTypeName,
                        g.parent.constructor.name].join(':'));
                }}
                rows.join(',')"
            )
        ),
        "Image:gone.png:PNG:Rectangle,PDF:art.pdf:Adobe PDF:Rectangle,\
         PDF:art.ai:Adobe PDF:Rectangle,EPS:art.eps:EPS:Rectangle,\
         Image:photo.psd:Photoshop:Rectangle,Image:photo.tif:TIFF:Rectangle,\
         Image:photo.jpg:JPEG:Rectangle,Image:photo.png:PNG:Rectangle"
    );
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{open}var first = doc.allGraphics[0], frame = first.parent;
                var empty = doc.pages[0].rectangles.add({{geometricBounds: [400, 100, 500, 300]}});
                var before = [empty.graphics.length, empty.allGraphics.length].join(' ');
                var placed = empty.place(File('/in/pattern.png'));
                [frame.graphics.length, frame.graphics[0].constructor.name,
                    frame.graphics[0].getElements()[0].constructor.name,
                    first.itemLink.parent === first, first.id !== frame.id,
                    first.allGraphics.length, doc.pages[0].allGraphics.length, before,
                    placed[0].constructor.name, placed[0].parent === empty,
                    placed[0].itemLink.name, app.pdfPlacePreferences.pageNumber,
                    doc.allGraphics[2].pdfAttributes.pageNumber].join(' ')"
            )
        ),
        "1 Graphic Image true true 0 9 0 0 Image true pattern.png 1 1"
    );
    let e = err(
        &mut host,
        &format!("{open}doc.allGraphics[1].pdfAttributes.pageNumber = 2;"),
    );
    assert_eq!((e.number, e.paged_code.as_str()), (30474, "readOnly"));
    let e = err(
        &mut host,
        &format!("{open}doc.allGraphics[0].parent.graphics.add();"),
    );
    assert_eq!(e.paged_code, "unknownMember");
}
