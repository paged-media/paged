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

//! Editing text the way a person does (engine ADR 1517): the caret's steps,
//! what one undo takes back and where it leaves the caret, and text copied
//! with its formatting. In a story's body and in a table cell, with "ü" and
//! an emoji, whose bytes are not their characters.

use paged_canvas_wasm::dispatch::WorkerCore;
use serde_json::{json, Value};

use crate::dispatch::{loaded_core, roundtrip};

struct Editor {
    core: WorkerCore,
    seq: u64,
    cell: Value,
}

impl Editor {
    /// The one-story document, its text "Hello world".
    fn open() -> Self {
        Editor {
            core: loaded_core(),
            seq: 10,
            cell: Value::Null,
        }
    }

    /// The caret in the first cell of a table put at the story's end.
    fn in_a_cell() -> Self {
        let mut e = Editor::open();
        let r = e.mutate(json!({ "op": "insertTable", "args": {
            "storyId": "story1", "rows": 2, "cols": 2 } }));
        e.cell = json!({ "tableId": r["createdId"]["id"]["table_id"], "row": 0, "col": 0 });
        e
    }

    fn send(&mut self, kind: &str, payload: Value) -> Value {
        self.seq += 1;
        let mut msg =
            json!({ "seq": self.seq, "protocol": paged_canvas::PROTOCOL_VERSION, "kind": kind });
        if !payload.is_null() {
            msg["payload"] = payload;
        }
        roundtrip(&mut self.core, &msg)
    }

    fn mutate(&mut self, mutation: Value) -> Value {
        let r = self.send("mutate", mutation);
        assert_eq!(r["kind"], "mutationApplied", "{r}");
        r["payload"].clone()
    }

    /// One key of the typing run `run`.
    fn key(&mut self, run: &str, op: &str, mut args: Value) {
        args["storyId"] = json!("story1");
        args["cell"] = self.cell.clone();
        let r = self.send(
            "mutateCoalesced",
            json!({ "coalesce": run, "mutation": { "op": op, "args": args } }),
        );
        assert_eq!(r["kind"], "mutationApplied", "{r}");
    }

    fn types(&mut self, run: &str, mut at: usize, text: &str) {
        for c in text.chars() {
            self.key(
                run,
                "insertText",
                json!({ "offset": at, "text": c.to_string() }),
            );
            at += c.len_utf8();
        }
    }

    fn text(&mut self) -> String {
        let r = self.send(
            "requestStoryContent",
            json!({ "storyId": "story1", "cell": self.cell }),
        );
        let paragraphs = r["payload"]["content"]["paragraphs"].as_array().unwrap();
        let lines: Vec<String> = paragraphs
            .iter()
            .map(|p| {
                let runs = p["runs"].as_array().unwrap();
                runs.iter().map(|r| r["text"].as_str().unwrap()).collect()
            })
            .collect();
        lines.join("\n")
    }

    /// Where `direction` takes the caret from `offset`.
    fn step(&mut self, offset: usize, direction: &str) -> Value {
        let r = self.send(
            "requestCaretNav",
            json!({ "storyId": "story1", "offset": offset, "direction": direction, "cell": self.cell }),
        );
        assert_eq!(r["kind"], "caretNavResult", "{r}");
        r["payload"]["offset"].clone()
    }

    /// One undo or redo: `[start, end]` of the text it changed.
    fn history(&mut self, kind: &str) -> Value {
        let r = self.send(kind, Value::Null);
        assert_eq!(r["kind"], format!("{kind}Applied"), "{r}");
        let at = &r["payload"]["textSelection"];
        if at.is_null() {
            return Value::Null;
        }
        assert_eq!(at["cell"], self.cell, "{r}");
        json!([at["start"], at["end"]])
    }

    /// The names of the last `n` steps, oldest first.
    fn steps(&mut self, n: usize) -> Vec<String> {
        let r = self.send("requestUndoLog", json!({ "limit": n }));
        let undo = r["payload"]["undo"].as_array().unwrap();
        undo.iter()
            .map(|s| s["label"].as_str().unwrap_or("?").to_string())
            .collect()
    }
}

#[test]
fn a_typed_word_is_one_step_and_undo_says_where_the_caret_belongs() {
    for mut e in [Editor::open(), Editor::in_a_cell()] {
        let before = e.text();
        e.types("typing.1", 0, "Grüße😀");
        e.types("typing.2", 11, " an");
        assert_eq!(e.text(), format!("Grüße😀 an{before}"));
        assert_eq!(e.steps(2), ["Typing", "Typing"]);
        assert_eq!(e.history("undo"), json!([11, 11]));
        assert_eq!(e.text(), format!("Grüße😀{before}"));
        assert_eq!(e.history("undo"), json!([0, 0]));
        assert_eq!(e.text(), before);
        assert_eq!(e.history("redo"), json!([0, 11]));
        assert_eq!(e.history("redo"), json!([11, 14]));
        assert_eq!(e.text(), format!("Grüße😀 an{before}"));
    }
}

#[test]
fn letters_taken_one_by_one_come_back_together() {
    for mut e in [Editor::open(), Editor::in_a_cell()] {
        e.types("typing.1", 0, "Grüße😀");
        // Backspace four times: the emoji, "e", "ß", "ü".
        for (start, end) in [(7, 11), (6, 7), (4, 6), (2, 4)] {
            e.key(
                "typing.2",
                "deleteRange",
                json!({ "start": start, "end": end }),
            );
        }
        assert!(e.text().starts_with("Gr"));
        assert_eq!(e.history("undo"), json!([2, 11]));
        assert!(e.text().starts_with("Grüße😀"));
        assert_eq!(e.history("redo"), json!([2, 2]));
    }
}

#[test]
fn the_caret_steps_by_character_word_and_story() {
    for mut e in [Editor::open(), Editor::in_a_cell()] {
        let rest = e.text().len();
        e.types("typing.1", 0, "Grüße 😀!");
        let end = "Grüße 😀!".len() + rest;
        assert_eq!(e.step(2, "nextCharacter"), json!(4));
        assert_eq!(e.step(4, "previousCharacter"), json!(2));
        assert_eq!(e.step(8, "nextCharacter"), json!(12));
        assert_eq!(e.step(0, "nextWord"), json!(8));
        assert_eq!(e.step(8, "previousWord"), json!(0));
        assert_eq!(e.step(3, "storyStart"), json!(0));
        assert_eq!(e.step(3, "storyEnd"), json!(end));
        assert_eq!(e.step(end, "nextCharacter"), Value::Null);
        assert_eq!(e.step(0, "previousCharacter"), Value::Null);
    }
}

#[test]
fn a_step_without_text_names_no_place() {
    let mut e = Editor::open();
    e.mutate(json!({ "op": "moveFrame", "args": {
        "frameId": "tf1", "transform": [1, 0, 0, 1, 9, 0] } }));
    assert_eq!(e.history("undo"), Value::Null);
}

/// The text's runs, and whether each is bold.
fn bold_of(e: &mut Editor) -> Vec<(String, bool)> {
    let r = e.send(
        "requestStoryContent",
        json!({ "storyId": "story1", "cell": e.cell }),
    );
    let paragraphs = r["payload"]["content"]["paragraphs"].as_array().unwrap();
    paragraphs
        .iter()
        .flat_map(|p| p["runs"].as_array().unwrap().clone())
        .filter(|r| r["text"] != "")
        .map(|r| {
            (
                r["text"].as_str().unwrap().to_string(),
                r["fontStyle"] == "Bold",
            )
        })
        .collect()
}

fn copy(e: &mut Editor, start: usize, end: usize) -> (String, String) {
    let r = e.send(
        "exportText",
        json!({ "storyId": "story1", "start": start, "end": end, "cell": e.cell }),
    );
    assert_eq!(r["kind"], "textExported", "{r}");
    (
        r["payload"]["text"].as_str().unwrap().to_string(),
        r["payload"]["formatting"].as_str().unwrap().to_string(),
    )
}

fn paste(e: &mut Editor, at: usize, (text, formatting): &(String, String)) -> Value {
    let cell = e.cell.clone();
    e.send(
        "mutate",
        json!({ "op": "batch", "args": { "ops": [
            { "op": "insertText", "args": { "storyId": "story1", "offset": at, "text": text, "cell": cell } },
            { "op": "formatInsertedText", "args": { "storyId": "story1", "offset": at, "formatting": formatting, "cell": cell } },
        ] } }),
    )
}

#[test]
fn pasted_text_keeps_its_formatting_and_one_undo_takes_it_back() {
    let mut e = Editor::open();
    // "Hello wörld", its second word bold.
    e.mutate(json!({ "op": "deleteRange", "args": { "storyId": "story1", "start": 7, "end": 8 } }));
    e.mutate(
        json!({ "op": "insertText", "args": { "storyId": "story1", "offset": 7, "text": "ö" } }),
    );
    e.mutate(json!({ "op": "setElementProperty", "args": {
        "elementId": { "kind": "storyRange", "id": { "story_id": "story1", "start": 6, "end": 11 } },
        "path": "characterFontStyle", "value": { "type": "text", "value": "Bold" } } }));
    let before = bold_of(&mut e);
    assert_eq!(before, [("Hello ".into(), false), ("wörld".into(), true)]);
    let copied = copy(&mut e, 4, 9);
    assert_eq!(copied.0, "o wö");
    let pasted = paste(&mut e, 0, &copied);
    assert_eq!(pasted["kind"], "mutationApplied", "{pasted}");
    assert_eq!(
        bold_of(&mut e),
        [
            ("o ".into(), false),
            ("wö".into(), true),
            ("Hello ".into(), false),
            ("wörld".into(), true)
        ]
    );
    assert_eq!(e.steps(1), ["Paste"]);
    assert_eq!(e.history("undo"), json!([0, 0]));
    assert_eq!(bold_of(&mut e), before);
    assert_eq!(e.history("redo"), json!([0, 5]));
    // Plain letters pasted into bold ones stay plain.
    let plain = copy(&mut e, 5, 10);
    assert_eq!(plain.0, "Hello");
    let at = e.text().len();
    paste(&mut e, at, &plain);
    assert_eq!(bold_of(&mut e).last(), Some(&("Hello".into(), false)));
}

#[test]
fn a_copied_paragraph_takes_its_attributes_along() {
    let mut e = Editor::open();
    e.mutate(json!({ "op": "insertText", "args": { "storyId": "story1", "offset": 11, "text": "\nend" } }));
    e.mutate(json!({ "op": "setElementProperty", "args": {
        "elementId": { "kind": "storyRange", "id": { "story_id": "story1", "start": 0, "end": 11 } },
        "path": "paragraphJustification", "value": { "type": "text", "value": "RightAlign" } } }));
    // The alignment at the first letter of each paragraph.
    let align = |e: &mut Editor| -> Vec<Value> {
        let mut at = 0;
        let mut out = Vec::new();
        for line in e.text().split('\n') {
            let r = e.send(
                "requestGet",
                json!({ "address": format!("storyRange:story1@{at}..{}", at + 1),
                    "path": "paragraphJustification" }),
            );
            out.push(r["payload"]["value"]["value"].clone());
            at += line.chars().count();
        }
        out
    };
    let right = align(&mut e)[0].clone();
    // The whole first paragraph with its end, put before "end".
    let copied = copy(&mut e, 0, 12);
    assert_eq!(copied.0, "Hello world\n");
    let r = paste(&mut e, 12, &copied);
    assert_eq!(r["kind"], "mutationApplied", "{r}");
    assert_eq!(e.text(), "Hello world\nHello world\nend");
    let now = align(&mut e);
    assert_eq!((&now[0], &now[1]), (&right, &right));
    assert_ne!(now[2], right);
    // Letters without the paragraph's end leave the paragraph as it is.
    let letters = copy(&mut e, 0, 5);
    paste(&mut e, 24, &letters);
    assert_eq!(e.text(), "Hello world\nHello world\nHelloend");
    assert_ne!(align(&mut e)[2], right);
}

#[test]
fn text_moves_between_a_cell_and_the_body() {
    let mut e = Editor::in_a_cell();
    let cell = e.cell.clone();
    e.types("typing.1", 0, "Größe");
    let copied = copy(&mut e, 0, "Größe".len());
    assert_eq!(copied.0, "Größe");
    e.cell = Value::Null;
    let r = paste(&mut e, 0, &copied);
    assert_eq!(r["kind"], "mutationApplied", "{r}");
    assert!(e.text().starts_with("GrößeHello"));
    let back = copy(&mut e, 0, 12);
    e.cell = cell;
    let r = paste(&mut e, 0, &back);
    assert_eq!(r["kind"], "mutationApplied", "{r}");
    assert_eq!(e.text(), "GrößeHelloGröße");
}

#[test]
fn formatting_of_other_text_is_refused() {
    let mut e = Editor::open();
    let (_, formatting) = copy(&mut e, 0, 5);
    let r = e.send(
        "mutate",
        json!({ "op": "formatInsertedText", "args": {
            "storyId": "story1", "offset": 6, "formatting": formatting, "cell": null } }),
    );
    assert_eq!(r["kind"], "mutationFailed", "{r}");
    assert_eq!(e.text(), "Hello world");
}
