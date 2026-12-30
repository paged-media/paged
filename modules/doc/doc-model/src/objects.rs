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

//! The objects of a Word document: itself, its blocks, runs and merge fields,
//! by where they are in the Word file.
//!
//! `<frame>` the document, `<frame>/b2` a block, `<frame>/b2/i0` a picture in
//! it, `<frame>/b4/c1/p0` the paragraph of a table's cell; `…/r3` a run and
//! `…/f0` the first merge field of a paragraph.

use std::collections::BTreeMap;

use docx_core::MergeField;
use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredParagraph, LoweredTable, StyleCollection};
use serde_json::{json, Value};

use crate::places::{native_paragraph, paragraph, paragraphs, plain, At};
use crate::{failed, refused, unknown, Answer, From, DOC};

/// What an id names in the document of `frame`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Id<'a> {
    pub frame: &'a str,
    pub part: Named,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Named {
    Document,
    Block(At),
    Picture(usize, usize),
    Run(At, usize),
    Field(At, u32),
}

impl<'a> Id<'a> {
    pub fn parse(kind: &str, id: &'a str) -> Option<Id<'a>> {
        let (frame, rest) = id.split_once('/').unwrap_or((id, ""));
        let rest = rest.split('/').filter(|_| !rest.is_empty());
        let steps: Option<Vec<(char, usize)>> = rest
            .map(|step| {
                let letter = step.chars().next()?;
                let digits = &step[letter.len_utf8()..];
                let plain = digits.bytes().all(|b| b.is_ascii_digit());
                Some((letter, digits.parse().ok().filter(|_| plain)?))
            })
            .collect();
        let body = |block| At { block, cell: None };
        let cell = |block, cell, para| At {
            block,
            cell: Some((cell, para)),
        };
        let field = |at, n| Some(Named::Field(at, u32::try_from(n).ok()?));
        let part = match (kind, steps?.as_slice()) {
            ("docxDocument", []) => Named::Document,
            ("block", &[('b', b)]) => Named::Block(body(b)),
            ("block", &[('b', b), ('i', i)]) => Named::Picture(b, i),
            ("block", &[('b', b), ('c', c), ('p', p)]) => Named::Block(cell(b, c, p)),
            ("run", &[('b', b), ('r', r)]) => Named::Run(body(b), r),
            ("run", &[('b', b), ('c', c), ('p', p), ('r', r)]) => Named::Run(cell(b, c, p), r),
            ("mergeField", &[('b', b), ('f', f)]) => field(body(b), f)?,
            ("mergeField", &[('b', b), ('c', c), ('p', p), ('f', f)]) => field(cell(b, c, p), f)?,
            _ => return None,
        };
        (!frame.is_empty()).then_some(Id { frame, part })
    }
}

pub(crate) fn block_address(frame: &str, at: At) -> String {
    DOC.address("block", &format!("{frame}/{at}"))
}

fn run_address(frame: &str, at: At, run: usize) -> String {
    DOC.address("run", &format!("{frame}/{at}/r{run}"))
}

pub(crate) fn field_address(frame: &str, at: At, occurrence: u32) -> String {
    DOC.address("mergeField", &format!("{frame}/{at}/f{occurrence}"))
}

/// The runs that show each merge field of a paragraph, by the field's place
/// among them.
pub(crate) fn fields(p: &LoweredParagraph) -> BTreeMap<u32, Vec<usize>> {
    let mut out: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (i, run) in p.runs.iter().enumerate() {
        if let Some(field) = &run.merge_field {
            out.entry(field.occurrence).or_default().push(i);
        }
    }
    out
}

/// The blocks of the list `block` is an item of: the paragraphs around it
/// with its Word list.
pub(crate) fn list_range(ir: &LoweredDoc, block: usize) -> Option<std::ops::RangeInclusive<usize>> {
    let blocks = &ir.story.blocks;
    let list = |b: &LoweredBlock| match b {
        LoweredBlock::Paragraph(p) => p.list.map(|l| l.num_id),
        LoweredBlock::Table(_) => None,
    };
    let own = list(blocks.get(block)?)?;
    let same = |b: &&LoweredBlock| list(b) == Some(own);
    let before = blocks[..block].iter().rev().take_while(same).count();
    let after = blocks[block + 1..].iter().take_while(same).count();
    Some(block - before..=block + after)
}

/// A paragraph's heading level, by its style's id or name, else by the style
/// that one is based on: a paragraph with formatting of its own has a style
/// made for it.
pub(crate) fn heading_level(ir: &LoweredDoc, p: &LoweredParagraph) -> Option<u32> {
    let level = |word: &str| -> Option<u32> {
        let number = word.trim_start();
        let digits = number.bytes().take_while(u8::is_ascii_digit).count();
        match &number[..digits] {
            "" => Some(1),
            n => n.parse().ok(),
        }
    };
    let by_id = |id: &str| {
        let id = id.to_ascii_lowercase();
        let end = id.rfind("heading").map(|i| &id[i + "heading".len()..])?;
        let number = end.trim_start();
        let only = number.bytes().all(|b| b.is_ascii_digit());
        only.then(|| level(end)).flatten()
    };
    let by_name = |name: &str| {
        let name = name.trim().to_ascii_lowercase();
        level(name.strip_prefix("heading")?)
    };
    let mut id = p.para_style_id.as_deref();
    for _ in 0..8 {
        let token = id?;
        if let Some(level) = by_id(token) {
            return Some(level);
        }
        let mut styles = ir.styles.iter();
        let style = styles.find(|s| s.collection == StyleCollection::Paragraph && s.id == token)?;
        if let Some(level) = by_name(&style.name) {
            return Some(level);
        }
        id = style.based_on.as_deref();
    }
    None
}

/// A table's text: its rows as lines, a tab between two cells.
fn table_text(t: &LoweredTable) -> String {
    let rows = (0..t.rows).map(|row| {
        let cells = t.cells.iter().filter(|c| c.row == row);
        let cells = cells.map(|c| {
            c.paragraphs
                .iter()
                .map(plain)
                .collect::<Vec<_>>()
                .join("\n")
        });
        cells.collect::<Vec<_>>().join("\t")
    });
    rows.collect::<Vec<_>>().join("\n")
}

/// The property `path` of an object, in the form the plug-in host answers.
pub(crate) fn get(from: &From, kind: &str, id: &str, path: &str) -> Answer<Value> {
    let address = DOC.address(kind, id);
    let what = match kind {
        "docxDocument" => "Word document",
        "block" => "Word block",
        "run" => "Word run",
        _ => "merge field",
    };
    let named = Id::parse(kind, id)
        .ok_or_else(|| refused("badAddress", format!("{address} is not a {what} address")))?;
    let missing = |what: &str| unknown(format!("{address}: no such {what}"));
    let word = from.word(named.frame)?;
    let ir = match &word {
        Some(word) => from.text_of(word)?,
        None => None,
    };
    let found = word.zip(ir);
    let none = || match named.part {
        Named::Document => {
            let frame = named.frame;
            unknown(format!("{address}: no Word document on frame {frame}"))
        }
        Named::Block(_) | Named::Picture(..) => missing("block"),
        Named::Run(..) => missing("run"),
        Named::Field(..) => missing("merge field"),
    };
    let (word, ir) = found.ok_or_else(none)?;
    let frame = named.frame;
    let value = match named.part {
        Named::Document => {
            let blocks = &ir.story.blocks;
            let tables = blocks
                .iter()
                .filter(|b| matches!(b, LoweredBlock::Table(_)));
            let tables = tables.count();
            match path {
                "fileName" => json!(word.label().file_name),
                "frame" => json!(paged_module_model::item_address(&word.item)),
                "stories" => {
                    let words = from.in_stories(vec![word])?;
                    let stories = words.iter().flat_map(|w| &w.document.stories);
                    json!(stories.map(|s| format!("story:{s}")).collect::<Vec<_>>())
                }
                "sourcePart" => json!(word.label().part),
                "blockCount" => json!(blocks.len()),
                "paragraphCount" => json!(blocks.len() - tables),
                "tableCount" => json!(tables),
                "imageCount" => json!(paragraphs(&ir).map(|(_, p)| p.images.len()).sum::<usize>()),
                "mergeFieldNames" => {
                    let mut names: Vec<&str> = Vec::new();
                    let runs = paragraphs(&ir).flat_map(|(_, p)| &p.runs);
                    for field in runs.filter_map(|r| r.merge_field.as_ref()) {
                        if !names.contains(&field.name.as_str()) {
                            names.push(&field.name);
                        }
                    }
                    json!(names)
                }
                "diagnostics" => {
                    json!(ir
                        .diagnostics
                        .iter()
                        .map(|d| &d.message)
                        .collect::<Vec<_>>())
                }
                _ => return Err(no_path(kind, path)),
            }
        }
        Named::Block(at) => {
            let p = paragraph(&ir, at);
            let table = match ir.story.blocks.get(at.block) {
                None => return Err(missing("block")),
                Some(LoweredBlock::Table(t)) if at.cell.is_none() => Some(t),
                Some(_) => None,
            };
            if p.is_none() && table.is_none() {
                return Err(missing("paragraph"));
            }
            match path {
                "kind" => json!(if table.is_some() {
                    "table"
                } else {
                    "paragraph"
                }),
                "index" => json!(at.block),
                "text" => json!(p.map(plain).or(table.map(table_text))),
                "paragraphStyle" => json!(p.and_then(|p| p.para_style_id.as_ref())),
                "headingLevel" => json!(p.and_then(|p| heading_level(&ir, p))),
                "bookmarks" => json!(p.map_or(&[][..], |p| &p.bookmarks)),
                "listItems" => {
                    let range = list_range(&ir, at.block).filter(|_| at.cell.is_none());
                    let item = |block| paragraph(&ir, At { block, cell: None }).map(plain);
                    json!(range.map(|r| r.filter_map(item).collect::<Vec<_>>()))
                }
                "runCount" => json!(p.map_or(0, |p| p.runs.len())),
                "rows" => json!(table.map(|t| t.rows)),
                "columns" => json!(table.map(|t| t.cols)),
                "widthPt" | "heightPt" => Value::Null,
                "document" => json!(DOC.address("docxDocument", frame)),
                _ => return Err(no_path(kind, path)),
            }
        }
        Named::Picture(block, image) => {
            let p = paragraph(&ir, At { block, cell: None });
            if ir.story.blocks.get(block).is_none() {
                return Err(missing("block"));
            }
            let image = p.and_then(|p| p.images.get(image));
            let image = image.ok_or_else(|| missing("picture"))?;
            match path {
                "kind" => json!("image"),
                "index" => json!(block),
                "text" => json!(""),
                "bookmarks" => json!([]),
                "runCount" => json!(0),
                "widthPt" => json!(image.width_pt),
                "heightPt" => json!(image.height_pt),
                "document" => json!(DOC.address("docxDocument", frame)),
                "paragraphStyle" | "headingLevel" | "listItems" | "rows" | "columns" => Value::Null,
                _ => return Err(no_path(kind, path)),
            }
        }
        Named::Run(at, run) => {
            let run = paragraph(&ir, at).and_then(|p| p.runs.get(run));
            let run = run.ok_or_else(|| missing("run"))?;
            match path {
                "text" => json!(run.text),
                "characterStyle" => json!(run.char_style_id),
                "hyperlink" => json!(run.hyperlink_url),
                "mergeField" => json!(run.merge_field.as_ref().map(|f| &f.name)),
                "block" => json!(block_address(frame, at)),
                _ => return Err(no_path(kind, path)),
            }
        }
        Named::Field(at, occurrence) => {
            let p = paragraph(&ir, at).ok_or_else(|| missing("merge field"))?;
            let runs = fields(p).remove(&occurrence);
            let runs = runs.ok_or_else(|| missing("merge field"))?;
            let field: &MergeField = p.runs[runs[0]]
                .merge_field
                .as_ref()
                .ok_or_else(|| failed("a merge field without its instruction"))?;
            match path {
                "name" => json!(field.name),
                "value" => json!(runs
                    .iter()
                    .map(|i| p.runs[*i].text.as_str())
                    .collect::<String>()),
                "instruction" => json!(field.instruction),
                "before" => json!(field.before),
                "after" => json!(field.after),
                "format" => json!(field.format),
                "mapped" => json!(field.mapped),
                "writable" => json!(is_writable(&ir, at)),
                "runs" => {
                    let runs = runs.iter().map(|run| run_address(frame, at, *run));
                    json!(runs.collect::<Vec<_>>())
                }
                "block" => json!(block_address(frame, at)),
                "document" => json!(DOC.address("docxDocument", frame)),
                _ => return Err(no_path(kind, path)),
            }
        }
    };
    Ok(json!({ "kind": "value", "value": value }))
}

/// Whether the text of the paragraph at `at` has one place in the document.
fn is_writable(ir: &LoweredDoc, at: At) -> bool {
    match at.cell {
        None => native_paragraph(ir, at.block, true).is_some(),
        Some(_) => ir
            .story
            .blocks
            .get(at.block)
            .is_some_and(doc_file::tables::is_native),
    }
}

fn no_path(kind: &str, path: &str) -> crate::Stop {
    refused("unknownPath", format!("{kind} has no path \"{path}\""))
}

/// The ids of a kind's objects, those within `within` when it is given:
/// a document, a block, or the frame that names a document.
pub(crate) fn list(from: &From, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
    let scope = within.map(scope);
    let mut out = Vec::new();
    for word in from.words()? {
        let frame = word.frame();
        let block = match scope {
            Some((only, _)) if only != Some(frame) => continue,
            Some((_, block)) => block,
            None => None,
        };
        if kind == "docxDocument" {
            out.push(frame.to_string());
            continue;
        }
        let Some(ir) = from.text_of(&word)? else {
            continue;
        };
        if kind == "block" && block.is_none() {
            for (i, b) in ir.story.blocks.iter().enumerate() {
                out.push(format!("{frame}/b{i}"));
                if let LoweredBlock::Paragraph(p) = b {
                    let pictures = 0..p.images.len();
                    out.extend(pictures.map(|k| format!("{frame}/b{i}/i{k}")));
                }
            }
            continue;
        }
        for (at, p) in paragraphs(&ir) {
            if block.is_some_and(|b| b != at.block) {
                continue;
            }
            match kind {
                // Within a table: the paragraphs of its cells.
                "block" => out.extend(at.cell.map(|_| format!("{frame}/{at}"))),
                "run" => out.extend((0..p.runs.len()).map(|run| format!("{frame}/{at}/r{run}"))),
                _ => out.extend(fields(p).into_keys().map(|n| format!("{frame}/{at}/f{n}"))),
            }
        }
    }
    Ok(out)
}

/// The frame, and the block, an address confines a list to.
fn scope(within: &str) -> (Option<&str>, Option<usize>) {
    let Some((kind, id)) = DOC.object(within) else {
        let item = within.split_once(':').filter(|(kind, _)| *kind != "plugin");
        return (item.map(|(_, id)| id), None);
    };
    match Id::parse(kind, id) {
        Some(Id {
            frame,
            part: Named::Document,
        }) => (Some(frame), None),
        Some(Id { frame, part }) => match part {
            Named::Block(at) => (Some(frame), Some(at.block)),
            Named::Picture(block, _) => (Some(frame), Some(block)),
            _ => (None, None),
        },
        None => (None, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_says_where_an_object_is() {
        let at = |kind, id| Id::parse(kind, id).map(|id| id.part);
        let cell = At {
            block: 4,
            cell: Some((1, 0)),
        };
        assert_eq!(at("docxDocument", "u1"), Some(Named::Document));
        assert_eq!(at("block", "u1/b4/c1/p0"), Some(Named::Block(cell)));
        assert_eq!(at("block", "u1/b2/i0"), Some(Named::Picture(2, 0)));
        assert_eq!(at("run", "u1/b4/c1/p0/r3"), Some(Named::Run(cell, 3)));
        assert_eq!(
            at("mergeField", "u1/b4/c1/p0/f2"),
            Some(Named::Field(cell, 2))
        );
        for (kind, id) in [
            ("docxDocument", "u1/b0"),
            ("block", "u1"),
            ("block", "u1/b4/c1"),
            ("block", "u1/b"),
            ("block", "u1/b+1"),
            ("run", "u1/b4"),
            ("run", "/b4/r0"),
            ("mergeField", "u1/b4/r0"),
        ] {
            assert_eq!(at(kind, id), None, "{kind} {id}");
        }
        assert_eq!(cell.to_string(), "b4/c1/p0");
    }
}
