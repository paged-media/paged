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

//! Engine ADR 1349 — InDesign's text on paged's: the index space (every
//! paragraph mark one character), the units, contents read and written at
//! insertion points and across marks, special characters, formatting, and
//! find and change, on the test host. The expectations are InDesign
//! 20.0.1's (the conformance cases record the same with the desktop).

use std::path::{Path, PathBuf};

use paged_compat_ids_dom::{run, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest};
use paged_host_api::TestHost;

fn engine() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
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

/// A document with one frame holding `text` (InDesign's spelling), `s` its
/// story, and `j`, a JSON writer.
fn setup(text: &str) -> String {
    format!(
        "var doc = app.open(File('/in/basic.idml'), false);
         var tf = doc.pages[0].textFrames.add({{ geometricBounds: [72, 72, 700, 500] }});
         tf.contents = {text:?};
         var s = tf.parentStory;
         function j(v) {{ return JSON.stringify(v); }}
         function list(c) {{ var r = []; for (var i = 0; i < c.length; i++) r.push([c[i].index, String(c[i].contents)]); return r; }}
        "
    )
}

#[test]
fn a_story_counts_every_paragraph_mark() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Alpha beta gamma.\rDelta epsilon.\rZeta eta theta"),
        "j([s.length, s.characters.length, s.insertionPoints.length, s.paragraphs.length,
            list(s.paragraphs), list(s.words).length, s.words[3].index, String(s.words[3].contents),
            s.characters[17].contents, s.insertionPoints[-1].index,
            s.characters[0].constructor.name, s.insertionPoints[0].constructor.name,
            s.characters[3].toSpecifier().replace(/\\d+/g, 'N')])"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"[47,47,48,3,[[0,"Alpha beta gamma.\r"],[18,"Delta epsilon.\r"],[33,"Zeta eta theta"]],8,18,"Delta","\r",47,"Character","InsertionPoint","/document[@id=N]//story[@id=N]/character[N]"]"#
    );
}

#[test]
fn a_range_has_units_as_indesign_counts_them() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Alpha beta gamma.\rDelta epsilon.\rZeta eta theta"),
        "s.characters.itemByRange(6, 9).pointSize = 20;
         s.paragraphs[1].pointSize = 14;
         var t = s.characters.itemByRange(8, 22).getElements()[0];
         j([String(t.contents), t.constructor.name, list(t.paragraphs), list(t.words), list(t.textStyleRanges),
            t.characters.length, t.insertionPoints.length, t.insertionPoints[-1].index,
            list(s.textStyleRanges), s.insertionPoints[17].paragraphs[0].index,
            s.insertionPoints[18].paragraphs[0].index, s.insertionPoints[17].words.length,
            s.characters.itemByRange(0, 4).contents])"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["ta gamma.\rDelta","Text",[[0,"Alpha beta gamma.\r"],[18,"Delta epsilon.\r"]],[[6,"beta"],[11,"gamma."],[18,"Delta"]],[[8,"ta"],[10," gamma.\r"],[18,"Delta epsilon.\r"]],15,16,23,[[0,"Alpha "],[6,"beta"],[10," gamma.\r"],[18,"Delta epsilon.\r"],[33,"Zeta eta theta"]],0,18,0,["Alpha"]]"#
    );
}

#[test]
fn contents_are_written_at_insertion_points_and_across_marks() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Alpha beta gamma.\rDelta epsilon.\rZeta eta theta"),
        "var out = [];
         s.insertionPoints[17].contents = 'X'; out.push(s.contents);
         s.insertionPoints[19].contents = 'Y'; out.push(s.contents);
         s.insertionPoints[-1].contents = 'Z'; out.push(s.contents);
         s.characters[0].contents = 'a'; out.push(s.contents);
         s.words[1].contents = 'BETA'; out.push(s.contents);
         s.paragraphs[1].contents = 'New second.\\r'; out.push(s.contents);
         s.paragraphs[0].contents = 'First only'; out.push(s.contents);
         out.push(s.insertionPoints[3].contents, s.insertionPoints.length, s.characters.length);
         j(out)"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["Alpha beta gamma.X\rDelta epsilon.\rZeta eta theta","Alpha beta gamma.X\rYDelta epsilon.\rZeta eta theta","Alpha beta gamma.X\rYDelta epsilon.\rZeta eta thetaZ","alpha beta gamma.X\rYDelta epsilon.\rZeta eta thetaZ","alpha BETA gamma.X\rYDelta epsilon.\rZeta eta thetaZ","alpha BETA gamma.X\rNew second.\rZeta eta thetaZ","First onlyNew second.\rZeta eta thetaZ","",38,37]"#
    );
}

#[test]
fn special_characters_are_written_and_read() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("a"),
        "var out = [];
         s.insertionPoints[-1].contents = SpecialCharacters.FORCED_LINE_BREAK;
         s.insertionPoints[-1].contents = 'b';
         out.push(String(s.characters[1].contents), s.characters[1].contents === SpecialCharacters.FORCED_LINE_BREAK, s.contents);
         tf.contents = 'a';
         s.insertionPoints[-1].contents = SpecialCharacters.EM_DASH;
         s.insertionPoints[-1].contents = SpecialCharacters.AUTO_PAGE_NUMBER;
         out.push(s.contents.charCodeAt(1), s.contents.charCodeAt(2), String(s.characters[2].contents));
         tf.contents = 'a';
         s.insertionPoints[-1].contents = SpecialCharacters.COLUMN_BREAK;
         s.insertionPoints[-1].contents = 'b';
         out.push(s.paragraphs.length, s.contents);
         j(out)"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["FORCED_LINE_BREAK",true,"a\nb",8212,24,"AUTO_PAGE_NUMBER",2,"a\rb"]"#
    );
}

#[test]
fn formatting_reads_and_writes_on_any_text() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Alpha beta gamma.\rDelta epsilon."),
        "var out = [];
         var w = s.words[1];
         w.pointSize = 20;
         w.tracking = -10;
         s.paragraphs[1].justification = Justification.CENTER_ALIGN;
         s.paragraphs[0].appliedParagraphStyle = 'Body';
         out.push(w.pointSize, s.words[0].pointSize, w.tracking, String(s.paragraphs[1].justification),
                  s.paragraphs[0].appliedParagraphStyle.name, s.paragraphs[1].characters[0].justification === Justification.CENTER_ALIGN);
         s.characters[0].appliedFont = 'Open Sans\\tRegular';
         out.push(s.characters[0].appliedFont, s.characters[0].fontStyle);
         j(out)"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"[20,12,-10,"CENTER_ALIGN","Body",true,"Open Sans\tRegular","Regular"]"#
    );
}

#[test]
fn find_and_change_follow_the_preferences() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Alpha beta gamma.\rDelta epsilon beta."),
        "var out = [];
         app.findGrepPreferences = NothingEnum.NOTHING;
         app.changeGrepPreferences = NothingEnum.NOTHING;
         app.findGrepPreferences.findWhat = 'beta';
         var f = s.findGrep();
         out.push(f.length, f[0].index, f[0].constructor.name, String(f[1].contents));
         out.push(doc.findGrep().length, app.findGrep().length, tf.findGrep().length, s.paragraphs[1].findGrep().length);
         app.changeGrepPreferences.changeTo = 'BETA!';
         var c = s.changeGrep();
         out.push(c.length, c[0].index, String(c[0].contents), s.contents);
         app.findTextPreferences = NothingEnum.NOTHING;
         app.findTextPreferences.findWhat = 'gamma.^p';
         out.push(s.findText().length);
         app.changeTextPreferences.changeTo = 'G^p';
         s.changeText();
         out.push(s.contents);
         j(out)"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"[2,6,"Word","beta",2,2,2,1,2,6,"BETA!","Alpha BETA! gamma.\rDelta epsilon BETA!.",1,"Alpha BETA! G\rDelta epsilon BETA!."]"#
    );
}

#[test]
fn a_footnote_is_put_in_at_an_insertion_point_and_written() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Text with a note."),
        "var f = s.insertionPoints[9].footnotes.add();
         f.contents = 'The note.';
         j([f.constructor.name, s.footnotes.length, String(f.contents), s.characters.length,
            String(s.footnotes[0].contents)])"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["Footnote",1,"The note.",18,"The note."]"#
    );
}

#[test]
fn a_table_is_added_at_the_story_end_and_its_cells_written() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Before table."),
        "var t = s.insertionPoints[-1].tables.add({ bodyRowCount: 3, columnCount: 2 });
         var out = [t.constructor.name, t.bodyRowCount, t.columnCount, t.cells.length, s.tables.length,
                    t.cells[0].name, t.cells[3].name];
         t.cells[0].contents = 'A1';
         t.cells[3].contents = 'B2';
         out.push(String(t.cells[0].contents), String(t.cells[3].contents));
         t.cells[0].merge(t.cells[1]);
         out.push(t.cells[0].columnSpan);
         t.bodyRowCount = 4;
         t.columnCount = 3;
         out.push(t.bodyRowCount, t.columnCount);
         var e = '';
         try { s.insertionPoints[0].tables.add(); } catch (x) { e = x.number; }
         out.push(e);
         t.columns[0].width = 100;
         out.push(t.rows.length, t.columns.length, t.rows[1].cells.length, t.columns[0].width,
                  t.rows[2].index, t.rows[0].parent.constructor.name);
         t.rows[3].remove();
         out.push(t.bodyRowCount, t.rows[3].isValid);
         j(out)"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["Table",3,2,6,1,"0:0","1:1","A1","B2",2,4,3,55,4,3,3,100,2,"Table",3,false]"#
    );
}

#[test]
fn content_types_wrap_and_frame_preferences_read_and_write() {
    let (_dir, mut host) = host();
    let src = format!(
        "{}{}",
        setup("Text."),
        "var r = doc.pages[0].rectangles.add({ geometricBounds: [600, 72, 700, 300] });
         var p = tf.textFramePreferences;
         p.insetSpacing = 6;
         var a = p.insetSpacing;
         p.insetSpacing = [1, 2, 3, 4];
         p.verticalJustification = VerticalJustification.CENTER_ALIGN;
         tf.textWrapPreferences.textWrapMode = TextWrapModes.BOUNDING_BOX_TEXT_WRAP;
         var e = '';
         try { r.contentType = ContentType.TEXT_TYPE; } catch (x) { e = x.number; }
         j([String(tf.contentType), String(r.contentType), e, a, p.insetSpacing, String(p.verticalJustification),
            String(tf.textWrapPreferences.textWrapMode), String(NothingEnum.nothing), SaveOptions.no === SaveOptions.NO,
            doc.paragraphStyleGroups.length, doc.allParagraphStyles.length > 1])"
    );
    assert_eq!(
        ok(&mut host, &src),
        r#"["TEXT_TYPE","UNASSIGNED",55,[6,6,6,6],[1,2,3,4],"CENTER_ALIGN","BOUNDING_BOX_TEXT_WRAP","NOTHING",true,0,true]"#
    );
}
