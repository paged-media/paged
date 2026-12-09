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

//! Engine ADR 1327 — the first InDesign mapping slice on the test host:
//! documents opened, saved, exported and closed; their pages, spreads,
//! stories, paragraphs and text frames through paged's own object model;
//! units, InDesign's text spelling, ids and specifiers, the collection
//! protocol, the presets and the page range, and the errors InDesign
//! raises. The template is the conformance cases' (`corpus/ids-scripts`).

use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{
    run, IdsError, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest,
};
use paged_host_api::{DocumentHost, TestHost};

fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A test host whose sandbox holds the template at `/in/basic.idml`, with
/// its face.
fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    std::fs::create_dir_all(dir.path().join("out")).unwrap();
    std::fs::copy(
        engine().join("corpus/ids-scripts/templates/basic.idml"),
        dir.path().join("in/basic.idml"),
    )
    .unwrap();
    let options = paged_canvas::CanvasOptions {
        font_registry: paged_canvas::font_registry_from_paths(&[
            engine().join("corpus/fonts/OpenSans.ttf")
        ]),
        ..Default::default()
    };
    let host = TestHost::with_options(dir.path(), options);
    (dir, host)
}

fn jsx(host: &mut TestHost, source: &str) -> RunOutcome {
    run(
        host,
        RunRequest {
            language: Language::ExtendScript,
            source: source.to_string(),
            origin: Origin::Text,
            args: Vec::new(),
            budget: RunBudget::default(),
        },
    )
}

/// The run's value as text; the run must not fail.
fn ok(host: &mut TestHost, source: &str) -> String {
    let out = jsx(host, source);
    assert!(out.error.is_none(), "{source}: {:?}", out.error);
    match out.result {
        IdsValue::String(s) => s,
        other => format!("{other:?}"),
    }
}

fn err(host: &mut TestHost, source: &str) -> IdsError {
    let out = jsx(host, source);
    out.error
        .unwrap_or_else(|| panic!("{source}: no error, result {:?}", out.result))
}

const OPEN: &str = "var doc = app.open(File('/in/basic.idml'), false);\n";

#[test]
fn an_idml_opens_untitled_and_a_window_makes_it_active() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{OPEN}[app.documents.length, doc.saved, doc.modified, /^Untitled-/.test(doc.name),
                  doc.pages.length, doc.spreads.length, doc.stories.length, doc.textFrames.length].join(' ')"
            )
        ),
        "1 false false true 2 2 3 3"
    );
    // An untitled document has no full name; no window, no active document.
    assert_eq!(err(&mut host, "app.documents[0].fullName").number, 90938);
    let e = err(&mut host, "app.activeDocument");
    assert_eq!((e.number, e.paged_code.as_str()), (90884, "noDocuments"));
    assert_eq!(err(&mut host, "app.selection").number, 90886);
    // Opened with a window (the default), it is active, and the documents
    // list newest first; one opened without a window joins the end (as
    // InDesign 20.0.1 lists them).
    assert_eq!(
        ok(
            &mut host,
            "var b = app.open(File('/in/basic.idml'));
             [app.documents.length, app.activeDocument.id === b.id, app.documents[0].id === b.id,
              app.documents[1].id < b.id, app.documents.item(0).index].join(' ')"
        ),
        "2 true true true 0"
    );
    assert_eq!(
        ok(
            &mut host,
            "var c = app.open(File('/in/basic.idml'), false);
             var d = app.documents.add();
             var e = app.documents.add(false);
             var ids = [];
             for (var i = 0; i < app.documents.length; i++) ids.push(app.documents[i].id);
             var first = [ids[0] === d.id, ids[1] === c.id, ids[4] === e.id];
             e.close(SaveOptions.NO); d.close(SaveOptions.NO); c.close(SaveOptions.NO);
             first.join(' ')"
        ),
        "true true true"
    );
    // Closed, a reference is invalid: InDesign's 45.
    let e = err(
        &mut host,
        "var d = app.documents[0]; d.close(SaveOptions.NO); [d.isValid, d.name]",
    );
    assert_eq!((e.number, e.paged_code.as_str()), (45, "invalidObject"));
    assert_eq!(
        ok(
            &mut host,
            "var d = app.documents[0]; d.close(); [d.isValid, app.documents.length].join(' ')"
        ),
        "false 0"
    );
    let e = err(&mut host, "app.open(File('/in/none.idml'))");
    assert_eq!((e.number, e.paged_code.as_str()), (29446, "missingFile"));
}

#[test]
fn frames_read_and_write_through_paged_s_model_in_the_script_s_units() {
    let (_dir, mut host) = host();
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}function r(b) {{ var o = []; for (var i = 0; i < b.length; i++) o.push(Math.round(b[i] * 1000) / 1000); return o.join(','); }}
             var head = null, frames = doc.textFrames, out = [];
             for (var i = 0; i < frames.length; i++) if (frames[i].label === 'headline') head = frames[i];
             out.push(r(head.geometricBounds));
             app.scriptPreferences.measurementUnit = MeasurementUnits.INCHES;
             out.push(r(head.geometricBounds));
             head.geometricBounds = ['1in', '72pt', '5cm', '30p'];
             app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
             out.push(r(head.geometricBounds));
             app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
             out.push(r(head.geometricBounds), head.overflows, head.parentPage.name, head.parentStory.contents);
             out.join(' | ')"
        ),
    );
    assert_eq!(
        out,
        "72,72,120,523.276 | 1,1,1.667,7.268 | 72,72,141.732,360 | 72,72,141.732,360 | false | 1 \
         | Hello InDesign Server"
    );
    // A value of the wrong shape, a unit InDesign does not know, a unit
    // paged has not (counted).
    let e = err(
        &mut host,
        &format!("{OPEN}doc.textFrames[0].geometricBounds = [1, 2]"),
    );
    assert_eq!(e.number, 30477);
    assert!(
        e.message.contains("Array of 4 Units, but received (1, 2)."),
        "{}",
        e.message
    );
    let e = err(
        &mut host,
        &format!("{OPEN}doc.textFrames[0].geometricBounds = ['1xx', 0, 1, 1]"),
    );
    assert_eq!((e.number, e.paged_code.as_str()), (30480, "badUnit"));
    // Ciceros and agates as InDesign measures them (engine ADR 1342).
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}function r(b) {{ var o = []; for (var i = 0; i < b.length; i++) o.push(Math.round(b[i] * 1000) / 1000); return o.join(','); }}
             app.scriptPreferences.measurementUnit = MeasurementUnits.CICEROS; var c = r(doc.textFrames[0].geometricBounds);
             app.scriptPreferences.measurementUnit = MeasurementUnits.AGATES; c + ' | ' + r(doc.textFrames[0].geometricBounds)"
        ),
    );
    assert_eq!(out, "10.948,5.63,31.28,40.92 | 27.222,14,77.778,101.748");
}

#[test]
fn text_is_spelled_as_indesign_spells_it() {
    let (_dir, mut host) = host();
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}var body; for (var i = 0; i < doc.textFrames.length; i++) if (doc.textFrames[i].label === 'body') body = doc.textFrames[i];
             var s = body.parentStory, p = s.paragraphs;
             var out = [escape(body.contents), p.length, escape(p[0].contents), escape(p[1].contents), s.textContainers.length,
                        s.textContainers[0].label];
             body.contents = 'One\\rTwo\\nlines';
             out.push(escape(s.contents), s.paragraphs.length);
             s.paragraphs[0].contents = 'First\\r';
             out.push(escape(s.contents));
             out.join(' | ')"
        ),
    );
    assert_eq!(
        out,
        "First%20paragraph%20of%20the%20body.%0DSecond%20paragraph%20of%20the%20body. | 2 \
         | First%20paragraph%20of%20the%20body.%0D | Second%20paragraph%20of%20the%20body. | 1 | body \
         | One%0DTwo%0Alines | 2 | First%0DTwo%0Alines"
    );
}

/// An overset frame's contents are the text it shows; written, they replace
/// that text and the hidden rest stays, as InDesign does.
#[test]
fn an_overset_frame_s_contents_are_what_it_shows() {
    let (_dir, mut host) = host();
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}var head; for (var i = 0; i < doc.textFrames.length; i++) if (doc.textFrames[i].label === 'headline') head = doc.textFrames[i];
             var words = []; for (var w = 0; w < 60; w++) words.push('word' + w);
             head.contents = words.join(' ');
             var shown = head.contents, all = head.parentStory.contents;
             head.contents = 'X';
             var after = head.parentStory.contents;
             [head.overflows || shown.length < all.length, shown.length < all.length,
              after === 'X' + all.substring(shown.length), after.length < all.length].join(' ')"
        ),
    );
    assert_eq!(out, "true true true true");
}

#[test]
fn ids_and_specifiers_are_indesign_s() {
    let (_dir, mut host) = host();
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}var f = doc.textFrames[0];
             [doc.toSpecifier() === '/document[@id=' + doc.id + ']',
              f.toSpecifier().replace(/@id=[0-9]+/, '@id=N'),
              f.id, f.parentStory.id, f.parentStory.toSpecifier().replace(/document\\[@id=[0-9]+\\]/, 'D'),
              f.parent.toSpecifier().replace(/document\\[@id=[0-9]+\\]/, 'D'), f.index, doc.textFrames[1].index,
              doc.pages[1].index, doc.pages[1].documentOffset, doc.pages[1].name, doc.pages[1].parent.id,
              doc.stories.itemByID(261).toSpecifier().replace(/document\\[@id=[0-9]+\\]/, 'D'),
              doc.textFrames.itemByID(1).isValid, doc.textFrames[-1].id,
              doc.textFrames.lastItem().toSpecifier().replace(/document\\[@id=[0-9]+\\]/, 'D'),
              doc.pages.everyItem().toSpecifier().replace(/document\\[@id=[0-9]+\\]/, 'D'),
              doc.textFrames.everyItem().label.join('+'), app.toSpecifier(), String(doc.textFrames)].join(' ')"
        ),
    );
    // A Self InDesign wrote (`u117`) reads back as its id (0x117).
    assert_eq!(
        out,
        "true /document[@id=N]/text-frame[0] 279 261 /D//story[@id=261] /D//spread[@id=207] 0 1 0 1 2 \
         222 /D/story[@id=261] false 302 /D/text-frame[@location=last] /D/page body+headline+ / \
         [object TextFrames]"
    );
}

#[test]
fn an_index_past_the_end_is_an_invalid_object() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!("{OPEN}[doc.pages[5].isValid, doc.textFrames.itemByName('none').isValid, doc.pages.item('2').name].join(' ')")
        ),
        "false false 2"
    );
    let e = err(&mut host, &format!("{OPEN}doc.pages[5].name"));
    assert_eq!((e.number, e.paged_code.as_str()), (45, "invalidObject"));
    assert_eq!(e.message, "Object is invalid");
}

#[test]
fn every_item_reads_arrays_and_writes_every_item() {
    let (_dir, mut host) = host();
    let out = ok(
        &mut host,
        &format!(
            "{OPEN}var all = doc.textFrames.everyItem();
             var before = all.label.join(',');
             all.label = 'x';
             [before, all.label.join(','), all.contents.length, all.toSpecifier().indexOf('/text-frame') > 0].join(' ')"
        ),
    );
    assert_eq!(out, "body,headline, x,x,x 3 true");
    // The run is one undo step.
    let doc = host.documents()[0];
    let model = host.model(doc).unwrap();
    model.undo().expect("the run's step");
    assert_eq!(model.undo().map(|_| ()), None);
}

#[test]
fn a_pdf_exports_through_a_preset_and_a_page_range() {
    let (dir, mut host) = host();
    for (preset, file) in [
        ("[High Quality Print]", "en.pdf"),
        ("[Qualitativ hochwertiger Druck]", "de.pdf"),
    ] {
        let out = ok(
            &mut host,
            &format!(
                "{OPEN}var p = app.pdfExportPresets.item('{preset}');
                 app.pdfExportPreferences.pageRange = '2';
                 try {{ doc.exportFile(ExportFormat.PDF_TYPE, File('/out/{file}'), false, p); }}
                 finally {{ app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES; doc.close(SaveOptions.NO); }}
                 [p.isValid, p.name, File('/out/{file}').exists].join(' ')"
            ),
        );
        assert_eq!(out, "true [High Quality Print] true");
    }
    let en = std::fs::read(dir.path().join("out/en.pdf")).unwrap();
    let de = std::fs::read(dir.path().join("out/de.pdf")).unwrap();
    assert_eq!(en, de, "both spellings name one profile");
    assert_eq!(
        ok(
            &mut host,
            "[app.pdfExportPresets.item('[Nope]').isValid, app.pdfExportPresets.length].join(' ')"
        ),
        "false 6"
    );
    let out = jsx(
        &mut host,
        &format!("{OPEN}app.pdfExportPreferences.pageRange = '1,2'; doc.exportFile(ExportFormat.PDF_TYPE, File('/out/b.pdf'))"),
    );
    assert_eq!(out.unsupported[0].code, "pdf-page-list");
    let e = err(
        &mut host,
        &format!("{OPEN}app.pdfExportPreferences.pageRange = '9'; doc.exportFile(ExportFormat.PDF_TYPE, File('/out/b.pdf'))"),
    );
    assert_eq!((e.number, e.paged_code.as_str()), (30481, "outOfRange"));
}

#[test]
fn a_document_saved_as_indd_is_paged_s_and_reopens() {
    let (dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{OPEN}doc.textFrames[0].label = 'kept';
                 doc.save(File('/out/saved.indd'));
                 var r = [doc.name, doc.saved, doc.fullName.fullName];
                 doc.close(SaveOptions.YES);
                 var again = app.open(File('/out/saved.indd'), false);
                 r.push(again.name, again.saved, again.textFrames[0].label);
                 r.join(' ')"
            )
        ),
        "saved.indd true /out/saved.indd saved.indd true kept"
    );
    // An InDesign document is not paged's: the converter is named.
    std::fs::write(
        dir.path().join("in/real.indd"),
        [0x06, 0x06, 0xED, 0xF5, 0xD8],
    )
    .unwrap();
    let out = jsx(&mut host, "app.open(File('/in/real.indd'))");
    let e = out.error.expect("refused");
    assert_eq!(e.number, 55);
    assert!(e.message.contains("paged ids converter"), "{}", e.message);
    assert_eq!(out.unsupported[0].code, "indd");
}

/// `app.serverSettings` and `app.errorListErrors` read what the instance
/// keeps (engine ADR 1329): the defaults on a host no server configured.
#[test]
fn the_server_settings_and_the_error_list_are_the_instance_s() {
    use paged_compat_ids_dom::server::{configure, record, ServerSettings};
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var s = app.serverSettings; [s.port, s.useErrorList, s.maximumErrors, app.errorListErrors.length].join(' ')"
        ),
        "0 false 100 0"
    );
    configure(
        &mut host,
        ServerSettings {
            port: 18383,
            configuration: "jobs".into(),
            use_error_list: true,
            maximum_errors: 2,
            ..ServerSettings::default()
        },
    );
    for n in [1, 2, 3] {
        record(
            &mut host,
            &IdsError::of("error", "", "", &format!("failure {n}"), None),
        );
    }
    assert_eq!(
        ok(
            &mut host,
            "var s = app.serverSettings, l = app.errorListErrors;
             var out = [s.port, s.configuration, s.useErrorList, l.length, l[0].listErrorCode,
                        l[0].listErrorMessage, l[1].listErrorLevel, l[1].listErrorTime instanceof Date, l[2].isValid];
             s.maximumErrors = 5; s.useErrorList = false;
             out.push(s.maximumErrors, s.useErrorList);
             out.join(' ')"
        ),
        "18383 jobs true 2 1 failure 2 1 true false 5 false"
    );
    let e = err(&mut host, "app.serverSettings.maximumErrors = 'many'");
    assert_eq!((e.number, e.paged_code.as_str()), (30477, "invalidValue"));
    let e = err(&mut host, "app.serverSettings.port = 1");
    assert_eq!(e.paged_code, "readOnly");
}

/// A persistent engine (`#targetengine`, engine ADR 1329) keeps its door to
/// paged's object model: a later run reaches the documents through the
/// objects an earlier one left in its globals.
#[test]
fn a_persistent_engine_keeps_its_objects() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!("#targetengine \"session\"\n{OPEN}var kept = doc.textFrames[0]; kept.label"),
        ),
        "body"
    );
    assert_eq!(
        ok(
            &mut host,
            "#targetengine \"session\"\nkept.label = 'again'; [kept.label, kept.parentStory.paragraphs.length].join(' ')"
        ),
        "again 2"
    );
}

/// Engine ADR 1371 — a page item's corner effects: each corner's option and
/// radius, written one by one and through `properties`, in the script's
/// unit; a number where an enumerator belongs is refused (as InDesign 20.0.1
/// answers the `corner-options` case).
#[test]
fn corner_options_read_and_write_in_the_script_s_units() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{OPEN}app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                var box = doc.pages[0].rectangles.add({{geometricBounds: [72, 72, 216, 288]}});
                box.topLeftCornerOption = CornerOptions.ROUNDED_CORNER;
                box.topLeftCornerRadius = 24;
                box.properties = {{bottomRightCornerOption: CornerOptions.INVERSE_ROUNDED_CORNER,
                    bottomRightCornerRadius: 30}};
                app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
                box.bottomRightCornerRadius = 5;
                app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                [String(box.topLeftCornerOption), box.topLeftCornerRadius,
                    String(box.bottomRightCornerOption),
                    Math.round(box.bottomRightCornerRadius * 1000) / 1000,
                    String(box.topRightCornerOption)].join(' ')"
            )
        ),
        "ROUNDED_CORNER 24 INVERSE_ROUNDED_CORNER 14.173 NONE"
    );
    let e = err(
        &mut host,
        &format!("{OPEN}doc.pages[0].rectangles.add().topRightCornerOption = 3;"),
    );
    assert_eq!((e.number, e.paged_code.as_str()), (30477, "invalidValue"));
}

/// Engine ADR 1374 — a page item's transparency and its fill's, stroke's and
/// content's: InDesign's defaults, written directly, through `properties`
/// and in a new item's record, the errors (as InDesign 20.0.1 answers the
/// `transparency` case); the general preferences.
#[test]
fn transparency_settings_read_and_write_paged_s_blending_rows() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "{OPEN}function b(s) {{
                    return String(s.blendingSettings.blendMode) + ' ' + s.blendingSettings.opacity;
                }}
                var box = doc.pages[0].rectangles.add({{geometricBounds: [72, 72, 216, 216]}});
                var before = b(box.contentTransparencySettings);
                box.transparencySettings.blendingSettings.blendMode = BlendMode.MULTIPLY;
                box.transparencySettings.blendingSettings.opacity = 60;
                box.properties = {{fillTransparencySettings:
                    {{blendingSettings: {{opacity: 45, blendMode: BlendMode.DARKEN}}}}}};
                box.strokeTransparencySettings.blendingSettings.blendMode = 2020625763;
                var made = doc.pages[0].rectangles.add({{geometricBounds: [300, 72, 400, 216],
                    transparencySettings: {{blendingSettings: {{opacity: 25}}}}}});
                var s = box.fillTransparencySettings.blendingSettings;
                [before, b(box.transparencySettings), b(box.fillTransparencySettings),
                    b(box.strokeTransparencySettings), b(made.transparencySettings),
                    s.parent.constructor.name, s.parent.parent === box,
                    s.toSpecifier().replace(/^.*\\]/, ''),
                    app.generalPreferences.ungroupRemembersLayers,
                    app.generalPreferences.uiBrightnessPreference,
                    app.generalPreferences.toSpecifier()].join('|')"
            )
        ),
        "NORMAL 100|MULTIPLY 60|DARKEN 45|SCREEN 100|NORMAL 25|FillTransparencySetting|true|\
         /@fill-transparency-settings/@blending-settings|true|0.5|/@general-preferences"
    );
    for (source, number, code) in [
        (
            "box.transparencySettings.blendingSettings.opacity = 150;",
            30477,
            "invalidValue",
        ),
        (
            "box.transparencySettings.blendingSettings.opacity = '50';",
            30477,
            "invalidValue",
        ),
        (
            "box.transparencySettings.blendingSettings.blendMode = 3;",
            30477,
            "invalidValue",
        ),
        (
            "box.transparencySettings = {blendingSettings: {opacity: 30}};",
            30474,
            "readOnly",
        ),
        (
            "app.generalPreferences.ungroupRemembersLayers = 3;",
            30477,
            "invalidValue",
        ),
    ] {
        let e = err(
            &mut host,
            &format!("{OPEN}var box = doc.pages[0].rectangles.add();\n{source}"),
        );
        assert_eq!(
            (e.number, e.paged_code.as_str()),
            (number, code),
            "{source}"
        );
    }
    let e = err(
        &mut host,
        &format!(
            "{OPEN}var box = doc.pages[0].rectangles.add();
            var s = box.transparencySettings.blendingSettings;
            box.remove();
            s.opacity;"
        ),
    );
    assert_eq!(e.paged_code, "removedObject");
}

/// Engine ADR 1372 — a page item's paths and points from the rulers in the
/// script's unit: a rectangle's box, a polygon's contour written open
/// through `properties`, a smooth point's other handle turning with the
/// one written, a path added open, a graphic line drawn by its points in
/// millimetres (as InDesign 20.0.1 answers the `paths` case).
#[test]
fn paths_and_points_read_and_write_from_the_rulers() {
    let (_dir, mut host) = host();
    let script = format!(
        "{OPEN}app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
        doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
        function r(v) {{
            if (v instanceof Array) {{
                var o = [];
                for (var i = 0; i < v.length; i++) o.push(r(v[i]));
                return '[' + o.join(',') + ']';
            }}
            return String(Math.round(v * 1000) / 1000);
        }}
        var out = [];
        var page = doc.pages[0];
        var box = page.rectangles.add({{geometricBounds: [100, 100, 200, 300]}});
        out.push([box.paths.length, String(box.paths[0].pathType), r(box.paths[0].entirePath)].join(' '));
        var poly = page.polygons.add();
        poly.paths[0].properties = {{entirePath: [[100, 400], [150, 300], [200, 400]],
            pathType: PathType.OPEN_PATH}};
        out.push([String(poly.paths[0].pathType), r(poly.geometricBounds)].join(' '));
        var p = poly.paths[0].pathPoints[1];
        p.leftDirection = [130, 300];
        p.rightDirection = [170, 300];
        out.push(String(p.pointType));
        p.rightDirection = [170, 320];
        out.push(r(p.leftDirection) + ' ' + String(p.pointType));
        var added = poly.paths.add({{entirePath: [[250, 300], [300, 400]]}});
        out.push([added.index, String(added.pathType), poly.paths.length].join(' '));
        added.remove();
        out.push(poly.paths.length);
        var line = page.graphicLines.add();
        line.paths[0].pathPoints[0].anchor = ['20mm', '180mm'];
        line.paths[0].pathPoints[1].anchor = ['90mm', '200mm'];
        out.push([String(line.paths[0].pathType), r(line.paths[0].entirePath)].join(' '));
        out.join('|')"
    );
    assert_eq!(
        ok(&mut host, &script),
        "1 CLOSED_PATH [[100,100],[100,200],[300,200],[300,100]]\
         |OPEN_PATH [300,100,400,200]\
         |SMOOTH\
         |[135.858,285.858] SMOOTH\
         |1 OPEN_PATH 2\
         |1\
         |OPEN_PATH [[56.693,510.236],[255.118,566.929]]"
    );
    let e = err(
        &mut host,
        &format!("{OPEN}doc.pages[0].polygons.add().paths[0].entirePath = 5;"),
    );
    assert_eq!((e.number, e.paged_code.as_str()), (30477, "invalidValue"));
}
