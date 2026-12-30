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

//! Writes to a Word document's objects: each batch patches the Word file and
//! changes the native text the same way.
//!
//! A write names text by its place in the Word file. Text edited on the page
//! since that file was written has no such place, and is refused.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

use doc_file::parts::LABEL_KEY;
use doc_file::session::{CloneParagraphEdit, MergeFieldEdit, ObjectEdits, RunTextEdit};
use doc_file::tables::{self, Live};
use docx_lower::ir::{LoweredBlock, LoweredDoc};
use paged_wire::Address;
use serde_json::{json, Value};

use crate::objects::{fields, list_range, Id, Named};
use crate::places::{native_paragraph, paragraph, paragraphs, plain, story_of, At};
use crate::words::{source_name, Word};
use crate::{failed, op, Answer, Args, From, Part, Read, Stop, Then, Write, DOC};

/// A place in a table cell's text on the page.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Cell {
    table: String,
    row: u32,
    col: u32,
}

/// Text to put in place of a range of a story, or of a cell of it.
struct Edit {
    story: String,
    cell: Option<Cell>,
    start: usize,
    end: usize,
    text: String,
}

/// What a batch writes in one Word document.
struct Plan<'a> {
    word: &'a Word,
    ir: &'a LoweredDoc,
    /// The runs that take new text, by their paragraph and place in it.
    runs: BTreeMap<(At, usize), String>,
    edits: ObjectEdits,
    /// The paragraphs written whole, and those written in part.
    whole: BTreeSet<At>,
    partial: BTreeSet<At>,
}

impl<'a> Plan<'a> {
    fn new(word: &'a Word, ir: &'a LoweredDoc) -> Plan<'a> {
        Plan {
            word,
            ir,
            runs: BTreeMap::new(),
            edits: ObjectEdits::default(),
            whole: BTreeSet::new(),
            partial: BTreeSet::new(),
        }
    }

    fn write(&mut self, address: &str, named: Named, path: &str, value: &Value) -> Answer<()> {
        let as_text = || {
            let text = value.as_str();
            text.ok_or_else(|| failed(format!("{address}: {path} takes a text")))
        };
        match (named, path) {
            (Named::Block(at), "text") => self.paragraph(at, as_text()?, address),
            (Named::Block(at), "listItems") => self.list_items(at, value, address),
            (Named::Picture(..), "text" | "listItems") => {
                Err(failed(format!("{address}: a picture has no text to write")))
            }
            (Named::Run(at, run), "text") => {
                self.part_of(at, address)?;
                let runs = paragraph(self.ir, at).map_or(0, |p| p.runs.len());
                if run >= runs {
                    return Err(failed(format!("{address}: no such run")));
                }
                self.run(at, run, as_text()?);
                Ok(())
            }
            (Named::Field(at, occurrence), "value") => {
                self.part_of(at, address)?;
                let runs = paragraph(self.ir, at).and_then(|p| fields(p).remove(&occurrence));
                let runs = runs.ok_or_else(|| failed(format!("{address}: no such merge field")))?;
                let value = as_text()?;
                self.edits.merge_fields.push(MergeFieldEdit {
                    block: at.block,
                    cell: at.cell.map(|c| c.0),
                    para: at.cell.map(|c| c.1),
                    occurrence,
                    value: value.to_string(),
                });
                for (k, run) in runs.into_iter().enumerate() {
                    let text = if k == 0 { value } else { "" };
                    self.runs.insert((at, run), text.to_string());
                }
                Ok(())
            }
            _ => {
                let kind = DOC.object(address).map_or("", |(kind, _)| kind);
                Err(failed(format!("{kind}.{path} is not writable")))
            }
        }
    }

    /// Note that a part of the paragraph at `at` is written.
    fn part_of(&mut self, at: At, address: &str) -> Answer<()> {
        if paragraph(self.ir, at).is_none() {
            return Err(failed(format!("{address}: no such paragraph")));
        }
        if self.whole.contains(&at) {
            return Err(twice(address, at));
        }
        self.partial.insert(at);
        Ok(())
    }

    fn run(&mut self, at: At, run: usize, text: &str) {
        self.runs.insert((at, run), text.to_string());
        let edit = RunTextEdit {
            block: at.block,
            cell: at.cell.map(|c| c.0),
            para: at.cell.map(|c| c.1),
            run,
            text: text.to_string(),
        };
        let place = |e: &RunTextEdit| (e.block, e.cell, e.para, e.run);
        self.edits.runs.retain(|e| place(e) != place(&edit));
        self.edits.runs.push(edit);
    }

    /// A paragraph's whole text: its first run takes it, the others are
    /// emptied, as a merge field's are.
    fn paragraph(&mut self, at: At, text: &str, address: &str) -> Answer<()> {
        let no = |why: &str| Err(failed(format!("{address}: {why}")));
        let Some(p) = paragraph(self.ir, at) else {
            return no("only a paragraph's text is writable");
        };
        if text.contains(['\n', '\r']) {
            return no("a paragraph's text is one paragraph and cannot hold a line break");
        }
        if p.runs.is_empty() {
            return no(
                "the paragraph is empty in the Word document, so it has no run to carry text",
            );
        }
        if self.partial.contains(&at) || !self.whole.insert(at) {
            return Err(twice(address, at));
        }
        for run in 0..p.runs.len() {
            self.run(at, run, if run == 0 { text } else { "" });
        }
        Ok(())
    }

    /// The items of the list a block is in: the first ones take the new
    /// texts, the rest go, and more items are copies of the last one.
    fn list_items(&mut self, at: At, value: &Value, address: &str) -> Answer<()> {
        let no = |why: &str| Err(failed(format!("{address}: {why}")));
        if at.cell.is_some() {
            return no("a table cell's paragraph is no list item");
        }
        let Some(range) = list_range(self.ir, at.block) else {
            return no("the block is not a list item");
        };
        let items = value
            .as_array()
            .map(|items| items.iter().map(Value::as_str));
        let Some(items) = items.and_then(|items| items.collect::<Option<Vec<_>>>()) else {
            return no("a list's items are a list of texts");
        };
        if items.is_empty() {
            return no("a list keeps at least one item");
        }
        let last = *range.end();
        let mut blocks = range;
        for (i, text) in items.into_iter().enumerate() {
            let address = format!("{address} item {}", i + 1);
            if let Some(block) = blocks.next() {
                let at = At { block, cell: None };
                if paragraph(self.ir, at).map(plain).as_deref() != Some(text) {
                    self.paragraph(at, text, &address)?;
                }
                continue;
            }
            if text.contains(['\n', '\r']) {
                return Err(failed(format!(
                    "{address}: an item is one paragraph and cannot hold a line break"
                )));
            }
            self.edits.clone_paragraphs.push(CloneParagraphEdit {
                source: last,
                after: last,
                text: text.to_string(),
            });
        }
        for block in blocks {
            let at = At { block, cell: None };
            if self.partial.contains(&at) || !self.whole.insert(at) {
                return Err(twice(address, at));
            }
            self.edits.delete_paragraphs.push(block);
        }
        Ok(())
    }

    /// The operations that change the text on the page.
    fn native(&self, page: &Page) -> Answer<Vec<Value>> {
        let mut edits = Vec::new();
        // An item goes with the paragraph break before it.
        for block in &self.edits.delete_paragraphs {
            let (story, before) = page.body(block - 1)?;
            let (own, text) = page.body(*block)?;
            if story != own {
                return Err(failed(format!(
                    "the list ending at block {block} spans two stories and cannot lose items"
                )));
            }
            edits.push(Edit {
                story: own.to_string(),
                cell: None,
                start: before.end,
                end: text.end,
                text: String::new(),
            });
        }
        // A new item's paragraph break ends the one before it, whose
        // properties it takes.
        let mut added: BTreeMap<usize, String> = BTreeMap::new();
        for new in &self.edits.clone_paragraphs {
            let text = added.entry(new.after).or_default();
            text.push('\n');
            text.push_str(&new.text);
        }
        for (after, text) in added {
            let (story, at) = page.body(after)?;
            edits.push(Edit {
                story: story.to_string(),
                cell: None,
                start: at.end,
                end: at.end,
                text,
            });
        }
        // Two empty runs start at one offset: the later one's text goes first.
        for ((at, run), text) in self.runs.iter().rev() {
            let p = paragraph(self.ir, *at).ok_or_else(|| failed("no such paragraph"))?;
            let old = &p.runs[*run].text;
            if old == text {
                continue;
            }
            let (story, cell, start) = match at.cell {
                None => {
                    let (story, range) = page.body(at.block)?;
                    (story, None, range.start)
                }
                Some((cell, para)) => {
                    let (story, cell, start) = page.cell(at.block, cell, para)?;
                    (story, Some(cell), start)
                }
            };
            let before = p.runs[..*run].iter().map(|r| r.text.len()).sum::<usize>();
            edits.push(Edit {
                story: story.to_string(),
                cell,
                start: start + before,
                end: start + before + old.len(),
                text: text.clone(),
            });
        }
        // Back to front, so that no edit moves the place of the next.
        edits.sort_by_key(|e| {
            let cell = e.cell.clone();
            (e.story.clone(), cell, Reverse((e.start, e.end)))
        });
        let mut ops = Vec::new();
        for e in edits {
            let mut at = json!({ "storyId": e.story });
            if let Some(cell) = e.cell {
                at["cell"] = json!({ "tableId": cell.table, "row": cell.row, "col": cell.col });
            }
            if e.end > e.start {
                let mut args = at.clone();
                args["start"] = json!(e.start);
                args["end"] = json!(e.end);
                ops.push(op("deleteRange", args));
            }
            if !e.text.is_empty() {
                at["offset"] = json!(e.start);
                at["text"] = json!(e.text);
                ops.push(op("insertText", at));
            }
        }
        Ok(ops)
    }

    /// The document's operations, and the Word file they go with.
    fn commit(&self, from: &From) -> Answer<(Vec<Value>, Part)> {
        let mut ops = self.native(&Page { from, plan: self })?;

        let part = &self.word.label().part;
        let docx = from.part(part)?.ok_or_else(|| {
            failed(format!(
                "the .docx part {part} is missing — re-link the document"
            ))
        })?;
        let session = self.word.session(docx).map_err(failed)?;
        let (saved, skipped) = session.save_object_edits(&self.edits).map_err(failed)?;
        if !skipped.is_empty() {
            return Err(failed(format!(
                "save-back refused the edit: {}",
                skipped.join("; ")
            )));
        }
        let mut label = self.word.label().clone();
        label.part = source_name(&saved);
        // Of older versions, which kept the text read beside the file.
        label.lowered = None;
        let removed = self.edits.delete_paragraphs.len();
        let added = self.edits.clone_paragraphs.len();
        label.blocks = Some(self.ir.story.blocks.len() + added - removed);
        // A placed document's text is its frame's, wherever that is.
        if self.word.document.is_placed() {
            label.sections = None;
        }
        let part = Part {
            path: label.part.clone(),
            bytes: saved,
        };
        ops.push(op(
            "setPluginMetadata",
            json!({
                "elementId": self.word.item, "key": LABEL_KEY, "value": label.text(),
                "caller": DOC.0,
            }),
        ));
        Ok((ops, part))
    }
}

fn twice(address: &str, at: At) -> Stop {
    failed(format!(
        "{address}: block {} is written twice in one batch",
        key(at)
    ))
}

fn key(at: At) -> String {
    let at = at.to_string();
    at.trim_start_matches('b').to_string()
}

/// The text of a planned document as it is on the page.
struct Page<'a> {
    from: &'a From<'a>,
    plan: &'a Plan<'a>,
}

impl<'a> Page<'a> {
    fn story(&self, index: usize) -> Answer<&'a str> {
        let stories = &self.plan.word.document.stories;
        let story = stories.get(index).map(String::as_str);
        story.ok_or_else(|| {
            failed("the document's label names no story to write (placed by an older version)")
        })
    }

    /// The story of a body paragraph and its range there, in caret offsets.
    fn body(&self, block: usize) -> Answer<(&'a str, std::ops::Range<usize>)> {
        let ir = self.plan.ir;
        let apart = self.plan.word.label().table_paragraphs == Some(true);
        let place = native_paragraph(ir, block, apart);
        let place = place.ok_or_else(|| {
            failed(format!(
                "block {block} has no place in a story this document can write"
            ))
        })?;
        let story = self.story(story_of(ir, block))?;
        let [content] = self.from.read([Read::Story(story.to_string())])?;
        let paragraphs = content["paragraphs"].as_array();
        let paragraphs =
            paragraphs.ok_or_else(|| failed(format!("story {story} cannot be read")))?;
        let text = |p: &Value| -> String {
            let runs = p["runs"].as_array().into_iter().flatten();
            runs.filter_map(|r| r["text"].as_str()).collect()
        };
        let opened = paragraph(ir, At { block, cell: None }).map(plain);
        let now = paragraphs.get(place).map(text);
        let opened = opened.unwrap_or_default();
        if now.as_ref() != Some(&opened) {
            return Err(edited("the paragraph", block));
        }
        let before = paragraphs[..place].iter().map(|p| text(p).len() + 1);
        let start = before.sum::<usize>();
        Ok((story, start..start + opened.len()))
    }

    /// The story and cell a table cell's paragraph is in, and where it starts
    /// in the cell's text.
    fn cell(&self, block: usize, cell: usize, para: usize) -> Answer<(&'a str, Cell, usize)> {
        let ir = self.plan.ir;
        let story = self.story(story_of(ir, block))?;
        let Some(LoweredBlock::Table(table)) = ir.story.blocks.get(block) else {
            return Err(failed(format!("block {block} is no table")));
        };
        let lines: Vec<String> = table.cells[cell].paragraphs.iter().map(plain).collect();
        let (row, col) = (table.cells[cell].row, table.cells[cell].col);
        let (live, ids) = self.tables()?;
        let found = tables::find(ir, &live).remove(&block);
        // Rows added or taken away: which one is this row now, no one knows.
        let found = found.filter(|i| live[*i].rows == table.rows);
        let found = found.ok_or_else(|| {
            failed(format!(
                "the table of block {block} cannot be found on the canvas (deleted, or reshaped \
                 with every cell edited)"
            ))
        })?;
        let now = live[found].cells.get(&(row, col));
        let now = now.ok_or_else(|| {
            failed(format!(
                "the cell of block {block} cannot be read; this engine cannot write a table cell"
            ))
        })?;
        if *now != lines.join("\n") {
            return Err(edited("a cell", block));
        }
        let stories = &self.plan.word.document.stories;
        let story = stories.get(live[found].story).map_or(story, String::as_str);
        let cell = Cell {
            table: ids[found].clone(),
            row,
            col,
        };
        let start = lines[..para].iter().map(|l| l.len() + 1).sum();
        Ok((story, cell, start))
    }

    /// The tables of the document's stories, and their ids.
    fn tables(&self) -> Answer<(Vec<Live>, Vec<String>)> {
        let mut found = Vec::new();
        for (story, id) in self.plan.word.document.stories.iter().enumerate() {
            let [tables] = self
                .from
                .read([Read::Query(format!("story:{id} > table"))])?;
            let tables = tables.as_array().into_iter().flatten();
            let tables = tables.filter_map(Value::as_str).enumerate();
            found.extend(tables.map(|(ordinal, address)| (story, ordinal, address)));
        }
        let sizes = found.iter().flat_map(|(_, _, address)| {
            let of = |path: &str| (address.to_string(), path.to_string());
            [of("tableRowCount"), of("tableColumnCount")]
        });
        let [sizes] = self.from.read([Read::Values(sizes.collect())])?;
        let size = |i: usize| sizes[i].as_f64().unwrap_or_default() as u32;
        let mut live = Vec::new();
        let mut cells = Vec::new();
        let mut ids = Vec::new();
        for (i, (story, ordinal, address)) in found.into_iter().enumerate() {
            let Ok(Address::Table { id }) = address.parse() else {
                continue;
            };
            let (rows, cols) = (size(2 * i), size(2 * i + 1));
            for at in (0..rows).flat_map(|row| (0..cols).map(move |col| (row, col))) {
                let cell = Address::Cell {
                    table_id: id.clone(),
                    row: at.0,
                    col: at.1,
                };
                cells.push((live.len(), at, cell.to_string()));
            }
            ids.push(id);
            live.push(Live {
                story,
                ordinal,
                rows,
                cols,
                cells: BTreeMap::new(),
            });
        }
        let wanted = cells
            .iter()
            .map(|(_, _, a)| (a.clone(), "text".to_string()));
        let [texts] = self.from.read([Read::Values(wanted.collect())])?;
        for (i, (table, at, _)) in cells.into_iter().enumerate() {
            if let Some(text) = texts[i].as_str() {
                live[table].cells.insert(at, text.to_string());
            }
        }
        Ok((live, ids))
    }
}

fn edited(what: &str, block: usize) -> Stop {
    failed(format!(
        "{what} of block {block} was edited on the canvas since the document was last written; \
         export the document (save-back) before writing it through the object model"
    ))
}

/// Object operations as one write.
pub(crate) fn plan(from: &From, ops: &[Value]) -> Answer<Write> {
    let mut sets = Vec::new();
    for op in ops {
        let what = op["op"].as_str().unwrap_or_default();
        if what != "set" {
            return Err(failed(format!(
                "paged.doc objects take set only ({what} refused)"
            )));
        }
        let address = op["address"].as_str().unwrap_or_default();
        let (kind, id) = DOC.object(address).unwrap_or_default();
        if !["run", "mergeField", "block"].contains(&kind) {
            return Err(failed(format!(
                "{address}: a Word document is written through its blocks, runs and merge fields"
            )));
        }
        let id = Id::parse(kind, id);
        let id = id.ok_or_else(|| failed(format!("{address} is not a {kind} address")))?;
        let path = op["path"].as_str().unwrap_or_default();
        sets.push((address, id, path, &op["value"]));
    }
    write(from, &sets)
}

fn write(from: &From, sets: &[(&str, Id, &str, &Value)]) -> Answer<Write> {
    let words = from.in_stories(from.words()?)?;
    let mut texts = BTreeMap::new();
    for (address, id, ..) in sets {
        if texts.contains_key(id.frame) {
            continue;
        }
        let word = words.iter().find(|w| w.frame() == id.frame);
        let word = word.ok_or_else(|| {
            let frame = id.frame;
            failed(format!("{address}: no Word document on frame {frame}"))
        })?;
        let ir = from.text_of(word)?;
        let ir =
            ir.ok_or_else(|| failed(format!("{address}: the document's parts are missing")))?;
        texts.insert(id.frame, (word, ir));
    }
    let mut plans: BTreeMap<&str, Plan> = BTreeMap::new();
    for (frame, (word, ir)) in &texts {
        plans.insert(frame, Plan::new(word, ir));
    }
    for (address, id, path, value) in sets {
        if let Some(plan) = plans.get_mut(id.frame) {
            plan.write(address, id.part, path, value)?;
        }
    }
    let mut out = Write::new(Vec::new(), Then::Applied);
    for plan in plans.values() {
        let (ops, part) = plan.commit(from)?;
        out.ops.extend(ops);
        out.parts.push(part);
    }
    Ok(out)
}

/// `fillMergeFields { document, values }`: every merge field the values name.
pub(crate) fn fill_merge_fields(from: &From, args: &Args) -> Answer<Write> {
    let word = from.named(args)?;
    let none = Args::new();
    let values = args.get("values").and_then(Value::as_object);
    let values = values.unwrap_or(&none);
    let ir = from.text_of(&word)?;
    let mut fill = Vec::new();
    let mut seen = BTreeSet::new();
    for (at, p) in ir.iter().flat_map(|ir| paragraphs(ir)) {
        for (occurrence, runs) in fields(p) {
            let field = p.runs[runs[0]].merge_field.as_ref();
            let Some((field, value)) = field.and_then(|f| values.get_key_value(&f.name)) else {
                continue;
            };
            seen.insert(field.as_str());
            fill.push((
                crate::objects::field_address(word.frame(), at, occurrence),
                Id {
                    frame: word.frame(),
                    part: Named::Field(at, occurrence),
                },
                value,
            ));
        }
    }
    let unknown: Vec<&String> = values
        .keys()
        .filter(|k| !seen.contains(k.as_str()))
        .collect();
    let answer = json!({ "filled": fill.len(), "unknown": unknown });
    let sets: Vec<_> = fill
        .iter()
        .map(|(address, id, value)| (address.as_str(), *id, "value", *value))
        .collect();
    let mut out = write(from, &sets)?;
    out.then = Then::Value(answer);
    Ok(out)
}
