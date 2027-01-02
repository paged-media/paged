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

//! A Word document's objects and commands without an editor (doc ADR 632):
//! what a script does to it, and the Word file written after it.

use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink, OpenOptions};
use paged_host_api::{ExportFormat, PdfExportOptions};
use paged_script::ScriptBudget;
use serde_json::{json, Value};

/// A document opened for scripts to work on.
struct Word {
    app: App,
    doc: paged_host_api::DocHandle,
}

const HELP: &str = r#"
const W = "plugin:media.paged.doc/";
const run = async (name, args = {}) =>
  JSON.parse(await paged.invoke("media.paged.doc.command." + name, args));
const get = async (at, path) => JSON.parse(await paged.get(at, path));
const all = async (selector) => JSON.parse(await paged.query(selector));
const text = (s) => JSON.parse(paged.get(s, "text")).value;
const rows = (name) =>
  JSON.parse(paged.read({ kind: "requestCollection", payload: { name } })).payload.items;
const why = async (name, args = {}) => {
  try { await run(name, args); return "done"; } catch (e) { return [e.code, e.message]; }
};
const say = (value) => console.log(JSON.stringify(value));
"#;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/doc/packages/doc-bundle/test/fixtures")
        .join(name)
}

fn file(name: &str) -> String {
    STANDARD.encode(std::fs::read(fixture(name)).unwrap())
}

impl Word {
    fn open(name: &str) -> Word {
        let mut app = App::new(AppOptions {
            notices: NoticeSink::Keep,
            console: ConsoleSink::Keep,
            assets: OpenOptions {
                no_system_fonts: true,
                ..OpenOptions::default()
            },
            ..AppOptions::default()
        });
        let doc = app.open_file(&fixture(name), &OpenOptions::default());
        let doc = doc.unwrap();
        app.activate(Some(doc));
        Word { app, doc }
    }

    /// What `source` says, each value as JSON.
    fn run(&mut self, source: &str) -> Vec<Value> {
        let budget = ScriptBudget {
            wall_clock_ms: None,
            ..ScriptBudget::default()
        };
        let done = self.app.run_script(&format!("{HELP}{source}"), budget);
        assert_eq!(done.error, None, "{:?}", done.output);
        let lines = done.output.iter();
        lines
            .map(|l| serde_json::from_str(l.trim_start_matches("[log] ")).unwrap())
            .collect()
    }

    fn steps(&mut self) -> usize {
        let session = self.app.session(self.doc).unwrap();
        session.model().unwrap().applied_log_len()
    }
}

/// The text of a written Word file's body.
fn body(file: &Value) -> String {
    let docx = STANDARD.decode(file["bytes"].as_str().unwrap()).unwrap();
    let ir = doc_file::DocSession::load(&docx).unwrap().lowered();
    format!("{:?}", ir.story)
}

#[test]
fn a_word_document_is_read_and_written_by_its_blocks_and_fields() {
    let mut word = Word::open("price-table.docx");
    let before = word.steps();
    let out = word.run(
        r#"
const [doc] = await all(W + "docxDocument");
say([await get(doc, "fileName"), await get(doc, "mergeFieldNames")]);
const [title, table] = await all(W + "block");
say([await get(title, "headingLevel"), await get(table, "kind"), await get(table, "rows")]);
const cells = await all(`"${table}" ${W}block`);
await paged.batch([
  { op: "set", address: title, path: "text", value: "Preise für 2027" },
  { op: "set", address: cells[0], path: "text", value: "Ware" },
]);
say([await get(title, "text"), (await get(table, "text")).split("\t")[0]]);
const [story] = await get(doc, "stories");
say(text(story).split("\n")[0]);
say(await run("fillMergeFields", { document: doc, values: { Name: "Zoë", City: "Wien" } }));
say(await run("exportDocx", { document: doc }));
"#,
    );
    assert_eq!(out[0], json!(["price-table.docx", ["Name"]]));
    assert_eq!(out[1], json!([1, "table", 3]));
    assert_eq!(out[2], json!(["Preise für 2027", "Ware"]));
    assert_eq!(out[3], "Preise für 2027");
    assert_eq!(out[4], json!({ "filled": 2, "unknown": ["City"] }));
    assert_eq!(out[5]["fileName"], "price-table.docx");
    let body = body(&out[5]);
    for text in ["Preise für 2027", "Ware", "Zoë"] {
        assert!(body.contains(text), "{text}");
    }
    // A script is one step, whatever it ran.
    assert_eq!(word.steps() - before, 1);
}

#[test]
fn the_file_a_document_was_opened_from_is_kept() {
    let mut word = Word::open("price-table.docx");
    let out = word.run(
        r#"
const [title] = await all(W + "block");
await paged.batch([{ op: "set", address: title, path: "text", value: "Preise" }]);
say(await run("exportOriginal"));
"#,
    );
    let kept = json!({ "bytes": file("price-table.docx"), "fileName": "price-table.docx" });
    assert!(out[0] == kept, "byte for byte");

    let plain = word.app.create_document(&Default::default()).unwrap();
    word.app.activate(Some(plain));
    let out = word.run(r#"say(await why("exportOriginal"));"#);
    let refused = json!(["failed", "this document was not opened from a file"]);
    assert_eq!(out[0], refused);
}

#[test]
fn text_edited_on_the_page_is_not_written_over() {
    let mut word = Word::open("merge-letter.docx");
    let out = word.run(
        r#"
const [doc] = await all(W + "docxDocument");
const [story] = await get(doc, "stories");
paged.insertText(story.slice(6), 0, "Now: ");
say(await why("fillMergeFields", { document: doc, values: { City: "Wien" } }));
say(await why("fillMergeFields", { document: doc, values: { OrderNo: "7" } }));
say(await why("fillMergeFields", { document: W + "docxDocument/none", values: {} }));
"#,
    );
    assert_eq!(out[0][0], "failed");
    assert!(out[0][1]
        .as_str()
        .unwrap()
        .contains("was edited on the canvas"));
    assert_eq!(out[1], "done");
    assert_eq!(out[2][0], "invalidValue");
}

#[test]
fn a_word_file_is_placed_and_formatted_text_pasted() {
    let mut word = Word::open("merge-letter.docx");
    let rtf = String::from_utf8(std::fs::read(fixture("memo.rtf")).unwrap()).unwrap();
    let source = format!(
        r#"
const placed = await run("placeDoc", {{ bytes: {bytes}, fileName: "table.docx" }});
say(Object.keys(placed));
say([await get(placed.document, "fileName"), await get(placed.document, "stories")]);
say(placed.story);
const {{ paragraphs }} = await run("pasteRtf", {{ rtf: {rtf}, story: placed.story, offset: 0 }});
say([paragraphs, text(placed.story)]);
say(await why("pasteRtf", {{ rtf: {rtf} }}));
say((await all(W + "docxDocument")).length);
"#,
        bytes = json!(file("table-body.docx")),
        rtf = json!(rtf),
    );
    let out = word.run(&source);
    assert_eq!(out[0], json!(["document", "frame", "story"]));
    assert_eq!(out[1], json!(["table.docx", [out[2]]]));
    assert!(out[3][0].as_u64().unwrap() > 1, "{out:?}");
    assert_eq!(out[4][0], "invalidValue");
    assert_eq!(out[5], 2);
}

#[test]
fn changes_and_comments_are_settled_by_their_id() {
    let mut word = Word::open("review-body.docx");
    let out = word.run(
        r#"
const changes = () => rows("trackedChanges");
const comments = () => rows("comments");
say([changes().length, comments().length]);
const doc = (path) => paged.get("doc", path);
say(await run("review.toggleTrackChanges"));
say([await doc("documentTrackChanges"), await doc("documentTrackChangesAuthor")]);
say(await run("review.markupNone"));
say(await doc("documentMarkupView"));
const [first] = changes();
say(await run("review.acceptChange", { id: first.id }));
say(changes().some((c) => c.id === first.id));
say(await why("review.acceptChange", { id: first.id }));
say(await why("review.rejectChange"));
await run("review.rejectAll");
say(changes().length);
const [root] = comments();
say(await run("review.replyComment", { id: root.id, text: "Done." }));
const reply = comments().at(-1);
say([reply.parentId === root.id, reply.text, reply.initials.length > 0, reply.id !== root.id]);
say(await run("review.resolveComment", { id: root.id }));
say(comments()[0].resolved);
say(await run("review.deleteComment", { id: reply.id }));
say(await why("review.deleteComment", { id: "none" }));
say(await why("review.nextChange"));
"#,
    );
    let applied = json!({ "applied": true });
    assert!(out[0][0].as_u64().unwrap() > 0 && out[0][1].as_u64().unwrap() > 0);
    for step in [1, 3, 5, 10, 12, 14] {
        assert_eq!(out[step], applied, "{step}: {out:?}");
    }
    assert_eq!(out[6], false);
    assert_eq!(out[7][0], "unknownAddress");
    assert_eq!(out[8][0], "invalidValue");
    assert_eq!(out[9], 0);
    assert_eq!(out[11], json!([true, "Done.", true, true]));
    assert_eq!(out[13], true);
    assert_eq!(out[15][0], "unknownAddress");
    let editors = out[16][1].as_str().unwrap();
    assert!(editors.contains("trackedChanges"), "{editors}");
}

/// Edit the first story of the fixture `name` with `edit`, export the Word
/// file and open that: the paragraphs' texts of the story before and after,
/// and what it is as the file holds it.
fn typed(name: &str, edit: &str) -> (Vec<String>, Vec<String>, docx_lower::ir::LoweredDoc) {
    let mut word = Word::open(name);
    let out = word.run(&format!(
        r#"
const [doc] = await all(W + "docxDocument");
const stories = (await get(doc, "stories")).map((s) => s.slice(6));
const [story] = stories;
{edit}
say(stories.map((s) => text("story:" + s)));
say(await run("exportDocx", {{ document: doc }}));
"#
    ));
    let docx = STANDARD.decode(out[1]["bytes"].as_str().unwrap()).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(name);
    std::fs::write(&path, &docx).unwrap();
    let mut again = Word::open(path.to_str().unwrap());
    let saved = again.run(
        r#"
const [doc] = await all(W + "docxDocument");
say((await get(doc, "stories")).map(text));
"#,
    );
    let lines = |texts: &Value| {
        let texts = texts.as_array().unwrap().iter();
        texts.map(|t| t.as_str().unwrap().to_string()).collect()
    };
    let ir = doc_file::DocSession::load(&docx).unwrap().lowered();
    (lines(&out[0]), lines(&saved[0]), ir)
}

/// The styles of the paragraphs whose text starts with one of `texts`.
fn styles(ir: &docx_lower::ir::LoweredDoc, texts: [&str; 2]) -> Vec<Option<String>> {
    let blocks = ir.story.blocks.iter();
    let paragraphs = blocks.filter_map(|b| match b {
        docx_lower::ir::LoweredBlock::Paragraph(p) => Some(p),
        docx_lower::ir::LoweredBlock::Table(_) => None,
    });
    let text = |p: &docx_lower::ir::LoweredParagraph| -> String {
        p.runs.iter().map(|r| r.text.as_str()).collect()
    };
    let named = paragraphs.filter(|p| texts.contains(&text(p).as_str()));
    named.map(|p| p.para_style_id.clone()).collect()
}

#[test]
fn enter_in_a_heading_makes_two() {
    let (now, saved, ir) = typed("price-table.docx", r#"paged.insertText(story, 5, "\n");"#);
    assert_eq!(saved, now);
    let (first, second) = now[0].split_once('\n').unwrap();
    let second = second.split('\n').next().unwrap();
    let styles = styles(&ir, [first, second]);
    assert_eq!(styles.len(), 2, "{now:?}");
    assert!(styles[0].is_some() && styles[0] == styles[1], "{styles:?}");
}

#[test]
fn a_tracked_paragraph_and_the_words_after_it_are_changes_in_the_file() {
    let (now, saved, ir) = typed(
        "outline-sections.docx",
        r#"
await run("review.toggleTrackChanges");
paged.insertText(story, 0, "\n");
paged.insertText(story, 0, "New first line");
"#,
    );
    assert_eq!(saved, now);
    assert!(now[0].starts_with("New first line\n"), "{now:?}");
    let docx_lower::ir::LoweredBlock::Paragraph(first) = &ir.story.blocks[0] else {
        panic!("a paragraph");
    };
    assert!(first.runs.iter().all(|r| r.change.is_some()), "{first:?}");
}

#[test]
fn a_removed_paragraph_takes_its_note_with_it() {
    let edit = r#"
const line = text("story:" + story).split("\n");
const bytes = (s) => unescape(encodeURIComponent(s)).length;
const at = line.findIndex((l) => /[\uE000-\uF8FF]/.test(l));
const from = line.slice(0, at).reduce((n, l) => n + bytes(l) + 1, 0);
paged.deleteRange(story, from, from + bytes(line[at]) + 1);
"#;
    let (now, saved, ir) = typed("structure.docx", edit);
    assert_eq!(saved, now);
    let before = doc_file::DocSession::load(&std::fs::read(fixture("structure.docx")).unwrap());
    let notes = |ir: &docx_lower::ir::LoweredDoc| ir.notes.len();
    assert!(notes(&ir) < notes(&before.unwrap().lowered()));
}

/// The text of a document's stories, and of their notes, in order.
fn said(app: &mut App, doc: paged_host_api::DocHandle) -> Vec<(String, Vec<String>)> {
    fn text(paragraphs: &[paged_model::Paragraph]) -> String {
        let runs = |p: &paged_model::Paragraph| p.runs.iter().map(|r| r.text.as_str()).collect();
        let lines: Vec<String> = paragraphs.iter().map(runs).collect();
        lines.join("\n")
    }
    let model = app.session(doc).unwrap().model().unwrap();
    let stories = model.scene().stories.iter().map(|s| &s.story.paragraphs);
    let notes = |ps: &Vec<paged_model::Paragraph>| {
        let notes = ps.iter().flat_map(|p| &p.footnotes);
        notes.map(|n| text(&n.paragraphs)).collect()
    };
    let mut all: Vec<_> = stories.map(|ps| (text(ps), notes(ps))).collect();
    all.retain(|(text, _)| !text.trim().is_empty());
    all.sort();
    all
}

#[test]
fn a_word_file_s_footnotes_are_in_its_idml_also_after_a_save() {
    let dir = tempfile::tempdir().unwrap();
    let report = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/doc/docx-conformance/fixtures/annual-report.docx");
    let mut app = App::new(AppOptions {
        notices: NoticeSink::Keep,
        ..AppOptions::default()
    });
    let mut from = report;
    let mut before = None;
    // The Word file, the `.paged` file made of it, and that saved again.
    for round in 0..3 {
        let doc = app.open_file(&from, &OpenOptions::default()).unwrap();
        let here = said(&mut app, doc);
        let notes: usize = here.iter().map(|(_, notes)| notes.len()).sum();
        assert_eq!(notes, 2, "{here:?}");
        assert_eq!(*before.get_or_insert(here.clone()), here, "round {round}");
        let out = paged_host::export::export_idml(app.session(doc).unwrap(), None).unwrap();
        let lost: Vec<String> = out.lost.iter().map(|l| l.message.clone()).collect();
        assert!(
            !lost.iter().any(|l| l.contains("different text")),
            "{lost:?}"
        );
        let idml = dir.path().join(format!("{round}.idml"));
        std::fs::write(&idml, &out.bytes).unwrap();
        let twin = app.open_file(&idml, &OpenOptions::default()).unwrap();
        assert_eq!(said(&mut app, twin), here, "round {round}");
        from = dir.path().join(format!("{round}.paged"));
        let paged = app.export_bytes(doc, ExportFormat::Paged, &PdfExportOptions::default());
        std::fs::write(&from, paged.unwrap()).unwrap();
    }
}

#[test]
fn a_line_typed_at_a_section_s_end_stays_in_it() {
    let edit = r#"
const end = unescape(encodeURIComponent(text("story:" + story))).length;
paged.insertText(story, end, "\nThe section's last line.");
"#;
    let (now, saved, _) = typed("outline-sections.docx", edit);
    assert!(now.len() > 1 && now[0].ends_with("The section's last line."));
    assert_eq!(saved, now);
}
