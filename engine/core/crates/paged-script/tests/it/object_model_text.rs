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

//! Text in paged's object model (engine ADRs 1345, 1346): a story's,
//! a range's and a frame's characters, words, lines, paragraphs, style
//! ranges and insertion points; contents and formatting written on any
//! range; a frame's text written; find and change as ranges.

use paged_canvas::CanvasOptions;
use paged_host_api::TestHost;
use paged_script::{run_on_host, ScriptBudget, ScriptResult};

fn host() -> (TestHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../corpus/ids-scripts/templates/basic.idml"
        ),
        dir.path().join("basic.idml"),
    )
    .expect("the template");
    // Text is set in faces the host has, so lines compose and threads flow.
    let font = |name: &str| {
        std::fs::read(format!(
            "{}/../../corpus/fonts/{name}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .expect("a corpus face")
    };
    let options = CanvasOptions {
        fonts: vec![font("Inter.ttf"), font("OpenSans.ttf")],
        ..CanvasOptions::default()
    };
    let host = TestHost::with_options(dir.path(), options);
    (host, dir)
}

fn run(host: &mut TestHost, source: &str) -> ScriptResult {
    let clock = || 0.0;
    run_on_host(host, source, ScriptBudget::default(), &clock)
}

fn lines(host: &mut TestHost, source: &str) -> Vec<String> {
    let result = run(host, source);
    assert_eq!(result.error, None, "{source}\n{:?}", result.output);
    result
        .output
        .into_iter()
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

/// A document with one text frame holding `text`, and helpers that print
/// a collection's contents.
const SETUP: &str = r#"
const d = paged.create({ size: "400x600", pages: 1 });
const f = d.pages[0].textFrames.add({ frameBounds: [20, 20, 500, 380] });
const s = f.story;
const c = (coll) => JSON.stringify(coll.map((t) => t.content));
"#;

#[test]
fn a_story_reads_in_every_unit() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        f.frameText = "Héllo, wörld! The ﬁnal office—“quoted” end.\nSecond 日本語 😀 end\n\nLast";
        const step = (n, f) => { try { return f(); } catch (e) { return n + ": " + e; } };
        console.log(step("words", () => c(s.words)));
        console.log(step("paras", () => c(s.paragraphs)));
        console.log(step("lens", () => [s.characters.length, s.insertionPoints.length, s.texts.length, s.lines.length].join(" ")));
        console.log(step("range", () => c(s.characters.itemByRange(0, 4))));
        console.log(c(s.lines), f.lines.length, f.overflows);
        console.log(step("w11", () => [s.characters[1].content, s.words[11].content, s.words[11].characters.length].join(" ")));
        console.log(s.textStyleRanges.length, JSON.stringify(s.texts[0].content));
        "#
        ),
    );
    assert_eq!(
        out[0],
        r#"["Héllo,","wörld!","The","ﬁnal","office","“quoted”","end.","Second","日本語","😀","end","Last"]"#
    );
    assert_eq!(
        out[1],
        r#"["Héllo, wörld! The ﬁnal office—“quoted” end.","Second 日本語 😀 end","","Last"]"#
    );
    // 44 + 15 + 0 + 4 characters; an insertion point more per paragraph.
    assert_eq!(out[2], "63 67 1 4");
    assert_eq!(out[3], r#"["H","é","l","l","o"]"#);
    assert_eq!(
        out[4],
        r#"["Héllo, wörld! The ﬁnal office—“quoted” end.","Second 日本語 😀 end","","Last"] 4 false"#
    );
    assert_eq!(out[5], "é Last 4");
    assert_eq!(
        out[6],
        r#"1 "Héllo, wörld! The ﬁnal office—“quoted” end.\nSecond 日本語 😀 end\n\nLast""#
    );
}

#[test]
fn a_range_has_units_and_takes_contents_and_formatting() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        f.frameText = "Alpha beta gamma.\nDelta epsilon.\nZeta eta theta";
        const t = s.range(8, 22);
        console.log(JSON.stringify(t.content), c(t.words), c(t.paragraphs));
        console.log(t.characters.length, t.insertionPoints.length);
        s.words[1].characterFontSize = 20;
        console.log(c(s.textStyleRanges), s.words[1].characterFontSize, s.words[0].characterFontSize);
        console.log(c(s.paragraphs[0].textStyleRanges));
        // Insertion points at a paragraph's end and at the next one's start.
        const ips = s.insertionPoints;
        ips[17].content = "X";
        console.log(JSON.stringify(s.content));
        s.insertionPoints[19].content = "Y";
        console.log(JSON.stringify(s.content));
        s.words[1].content = "BETA";
        s.paragraphs[1].content = "New second.";
        console.log(JSON.stringify(s.content));
        s.paragraphs[2].applyStyle("");
        "#
        ),
    );
    assert_eq!(
        out[0],
        r#""ta gamma.\nDelta" ["beta","gamma.","Delta"] ["Alpha beta gamma.","Delta epsilon."]"#
    );
    assert_eq!(out[1], "14 16");
    assert_eq!(
        out[2],
        r#"["Alpha ","beta"," gamma.\nDelta epsilon.\nZeta eta theta"] 20 12"#
    );
    assert_eq!(out[3], r#"["Alpha ","beta"," gamma."]"#);
    assert_eq!(
        out[4],
        r#""Alpha beta gamma.X\nDelta epsilon.\nZeta eta theta""#
    );
    assert_eq!(
        out[5],
        r#""Alpha beta gamma.X\nYDelta epsilon.\nZeta eta theta""#
    );
    assert_eq!(
        out[6],
        r#""Alpha BETA gamma.X\nNew second.\nZeta eta theta""#
    );
}

#[test]
fn a_frame_shows_its_share_of_a_thread_and_takes_new_text() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "400x600", pages: 1 });
        const a = d.pages[0].textFrames.add({ frameBounds: [20, 20, 45, 200] });
        const b = d.pages[0].textFrames.add({ frameBounds: [100, 20, 400, 200] });
        a.link(b);
        a.story.content = "One two three four five six seven eight nine ten eleven twelve.\nSecond paragraph here.";
        const before = b.frameText;
        console.log(a.lines.length > 0, b.paragraphs.length, JSON.stringify(b.paragraphs.map((p) => p.content)));
        b.frameText = "Replaced.";
        console.log(JSON.stringify(a.story.content), JSON.stringify(a.frameText + "|" + b.frameText));
        console.log(a.story.content.indexOf(a.frameText) === 0, a.story.content.endsWith("Replaced."), before.length > 0);
        "#,
    );
    assert_eq!(
        out[0],
        r#"true 2 ["One two three four five six seven eight nine ten eleven twelve.","Second paragraph here."]"#
    );
    // The frame's share is replaced; the text before it stays and reflows.
    assert_eq!(
        out[1],
        r#""One two three four five six sevReplaced." "One two three four five six |sevReplaced.""#
    );
    assert_eq!(out[2], "true true true");
}

#[test]
fn find_and_change_answer_ranges_in_their_scope() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        f.frameText = "Café 12 naïve 345\nSecond café 6";
        const hits = d.find("\\d+", { mode: "pattern" });
        console.log(c(hits), hits[0].kind);
        console.log(c(s.paragraphs[1].find("caf", { mode: "pattern" })), c(s.paragraphs[1].find("caf", {})));
        console.log(c(s.find("^\\w", { mode: "pattern" })), s.find("$", { mode: "pattern" }).length);
        const changed = s.change("(\\d)(\\d*)", "<$2$1>", { mode: "pattern" });
        console.log(c(changed), JSON.stringify(s.content));
        console.log(c(s.paragraphs[0].change("é", "e", { mode: "literal", matchCase: true })), JSON.stringify(s.content));
        console.log(c(s.change("nothing", "x", {})));
        d.undo();
        console.log(JSON.stringify(s.content));
        "#
        ),
    );
    assert_eq!(out[0], r#"["12","345","6"] text"#);
    assert_eq!(out[1], r#"["caf"] ["caf"]"#);
    assert_eq!(out[2], r#"["C"] 1"#);
    assert_eq!(
        out[3],
        r#"["<21>","<453>","<6>"] "Café <21> naïve <453>\nSecond café <6>""#
    );
    assert_eq!(out[4], r#"["e"] "Cafe <21> naïve <453>\nSecond café <6>""#);
    assert_eq!(out[5], "[]");
    assert_eq!(out[6], r#""Café <21> naïve <453>\nSecond café <6>""#);
}

#[test]
fn tables_footnotes_and_anchored_frames_stand_in_the_text() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        f.frameText = "Before the table.\nAfter it.";
        s.insertTable({ rows: 2, cols: 3 });
        const t = s.tables[0];
        console.log(s.tables.length, t.kind, t.cells.length, t.tableRowCount, t.tableColumnCount, t.story.address === s.address);
        t.cells[1].cellText = "B1";
        t.cells[5].cellText = "Last\ncell";
        console.log(JSON.stringify(t.cells.map((c) => c.cellText)));
        t.insertRow(1);
        console.log(t.tableRowCount, t.cells.length);
        t.cells[0].setSpan(1, 2);
        console.log(t.cells[0].columnSpan, t.cells.length);
        const id = s.range(6, 6).insertFootnote("A note.");
        const notes = JSON.parse(paged.collection("footnotes"));
        console.log(typeof id, s.footnotes.length, s.paragraphs[0].footnotes.length, notes[0].text.indexOf("A note.") >= 0);
        d.documentFootnoteStartAt = 3;
        console.log(d.documentFootnoteStartAt);
        const a = s.range(2, 2).insertAnchoredFrame(40, 20);
        console.log(a.kind, s.anchoredFrames.length, s.anchoredFrames[0].address === a.address, a.anchoredPosition);
        t.delete();
        console.log(s.tables.length);
        "#
        ),
    );
    assert_eq!(out[0], "1 table 6 2 3 true");
    assert_eq!(out[1], r#"["","B1","","","","Last\ncell"]"#);
    assert_eq!(out[2], "3 9");
    assert_eq!(out[3], "2 8");
    assert_eq!(out[4], "string 1 1 true");
    assert_eq!(out[5], "3");
    assert!(out[6].starts_with("frame 1 true "), "{out:?}");
    assert_eq!(out[7], "0");
}

#[test]
fn special_characters_and_breaks_have_paged_s_names() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        const sc = paged.specialCharacters;
        f.frameText = "a" + sc.emDash + "b" + sc.forcedLineBreak + "c" + sc.tab + sc.autoPageNumber;
        console.log(s.paragraphs.length, s.words.length, s.characters.length, s.content.codePointAt(6).toString(16));
        // A page break: a paragraph break whose new paragraph starts on the next page.
        s.range(3, 3).content = sc.paragraphBreak;
        s.paragraphs[1].paragraphStartParagraph = paged.breaks.pageBreak;
        console.log(s.paragraphs.length, s.paragraphs[1].paragraphStartParagraph, Object.isFrozen(sc));
        "#
        ),
    );
    assert_eq!(out[0], "1 4 7 e018");
    assert_eq!(out[1], "2 NextPage true");
}

#[test]
fn styles_are_based_on_one_another_and_a_frame_keeps_leading_space() {
    let (mut host, _dir) = host();
    let out = lines(
        &mut host,
        &format!(
            "{SETUP}{}",
            r#"
        const body = d.paragraphStyles.add({ name: "Body", characterFontSize: 11 });
        const lead = d.paragraphStyles.add({ name: "Lead", basedOn: body });
        console.log(lead.basedOn && lead.basedOn.address === body.address);
        const other = d.paragraphStyles.add({ name: "Other" });
        lead.basedOn = other;
        console.log(lead.basedOn.address === other.address);
        lead.basedOn = "";
        console.log(JSON.stringify(lead.get("basedOn")));
        f.frameText = " leading space.\nNext";
        console.log(JSON.stringify(f.frameText));
        "#
        ),
    );
    assert_eq!(out[0], "true");
    assert_eq!(out[1], "true");
    assert_eq!(out[2], "null");
    assert_eq!(out[3], r#"" leading space.\nNext""#);
}
