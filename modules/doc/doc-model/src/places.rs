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

//! Where a paragraph of the Word file is among the native ones.

use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredParagraph};

/// A paragraph of the Word document: a body block, or the `(cell, paragraph)`
/// of a table block.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct At {
    pub block: usize,
    pub cell: Option<(usize, usize)>,
}

impl std::fmt::Display for At {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.cell {
            Some((cell, para)) => write!(f, "b{}/c{cell}/p{para}", self.block),
            None => write!(f, "b{}", self.block),
        }
    }
}

pub(crate) fn plain(p: &LoweredParagraph) -> String {
    p.runs.iter().map(|r| r.text.as_str()).collect()
}

/// The paragraph at `at`.
pub(crate) fn paragraph(ir: &LoweredDoc, at: At) -> Option<&LoweredParagraph> {
    match (ir.story.blocks.get(at.block)?, at.cell) {
        (LoweredBlock::Paragraph(p), None) => Some(p),
        (LoweredBlock::Table(t), Some((cell, para))) => t.cells.get(cell)?.paragraphs.get(para),
        _ => None,
    }
}

/// Every paragraph in the order of the document, a table's cells at its place.
pub(crate) fn paragraphs(ir: &LoweredDoc) -> impl Iterator<Item = (At, &LoweredParagraph)> {
    ir.story.blocks.iter().enumerate().flat_map(|(block, b)| {
        let (body, cells) = match b {
            LoweredBlock::Paragraph(p) => (Some(p), &[][..]),
            LoweredBlock::Table(t) => (None, &t.cells[..]),
        };
        let body = body.map(|p| (At { block, cell: None }, p));
        let cells = cells.iter().enumerate().flat_map(move |(cell, c)| {
            let at = move |para| At {
                block,
                cell: Some((cell, para)),
            };
            let paras = c.paragraphs.iter().enumerate();
            paras.map(move |(para, p)| (at(para), p))
        });
        body.into_iter().chain(cells)
    })
}

/// The story a block is in, by its place among the document's.
pub(crate) fn story_of(ir: &LoweredDoc, block: usize) -> usize {
    let starts = ir.story_starts();
    starts.iter().rposition(|s| *s <= block).unwrap_or(0)
}

/// Which native paragraph of its story a body paragraph is. None for one a
/// page or column break splits: it is several.
///
/// Each block starts a native paragraph. In a document opened before 2026-10
/// (`tables_apart` off) the text after a table went on in the table's
/// paragraph, and an empty paragraph before a table took it.
pub(crate) fn native_paragraph(ir: &LoweredDoc, block: usize, tables_apart: bool) -> Option<usize> {
    let blank =
        |p: &LoweredParagraph| p.runs.iter().all(|r| r.text.is_empty()) && p.images.is_empty();
    let first = ir.story_starts()[story_of(ir, block)];
    // The place after the last paragraph, whether that one takes the text
    // that follows, and whether it takes a table.
    let mut next = usize::from(!tables_apart);
    let mut takes_text = !tables_apart;
    let mut takes_table = !tables_apart;
    for (i, b) in ir.story.blocks.iter().enumerate().skip(first) {
        let body = match b {
            LoweredBlock::Paragraph(p) => std::slice::from_ref(p),
            LoweredBlock::Table(t) if !t.flow.is_empty() => &t.flow,
            LoweredBlock::Table(_) => {
                next += usize::from(!takes_table);
                takes_text = !tables_apart;
                takes_table = false;
                continue;
            }
        };
        for p in body {
            let at = next - usize::from(takes_text);
            if i == block {
                let whole = matches!(b, LoweredBlock::Paragraph(p) if p.segments.is_empty());
                return whole.then_some(at);
            }
            next = at + 1 + p.segments.len();
            takes_text = false;
            takes_table = !tables_apart && blank(p);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use docx_lower::ir::{LoweredCell, LoweredRun, LoweredSection, LoweredTable};

    use super::*;

    fn para(texts: &[&str]) -> LoweredParagraph {
        let run = |text: &&str| LoweredRun {
            text: text.to_string(),
            ..LoweredRun::default()
        };
        LoweredParagraph {
            runs: texts.iter().map(run).collect(),
            ..LoweredParagraph::default()
        }
    }

    fn doc(blocks: Vec<LoweredBlock>) -> LoweredDoc {
        let mut ir = LoweredDoc::default();
        ir.story.blocks = blocks;
        ir
    }

    fn text(texts: &[&str]) -> LoweredBlock {
        LoweredBlock::Paragraph(para(texts))
    }

    fn table() -> LoweredTable {
        LoweredTable {
            rows: 1,
            cols: 1,
            cells: vec![LoweredCell {
                paragraphs: vec![para(&["Line ", "one"]), para(&["Grüße"])],
                ..LoweredCell::default()
            }],
            ..LoweredTable::default()
        }
    }

    fn blocks() -> Vec<LoweredBlock> {
        let set_as_text = LoweredTable {
            flow: vec![para(&["tall"])],
            ..table()
        };
        vec![
            LoweredBlock::Table(table()),
            text(&["after"]),
            text(&[""]),
            LoweredBlock::Table(table()),
            text(&["a", "b"]),
            LoweredBlock::Table(table()),
            LoweredBlock::Table(table()),
            LoweredBlock::Table(set_as_text),
            text(&["end"]),
        ]
    }

    fn places(ir: &LoweredDoc, tables_apart: bool) -> Vec<Option<usize>> {
        let blocks = 0..ir.story.blocks.len();
        blocks
            .map(|b| native_paragraph(ir, b, tables_apart))
            .collect()
    }

    #[test]
    fn every_block_has_paragraphs_of_its_own() {
        let none = None;
        let own = [
            none,
            Some(1),
            Some(2),
            none,
            Some(4),
            none,
            none,
            none,
            Some(8),
        ];
        assert_eq!(places(&doc(blocks()), true), own);
    }

    #[test]
    fn before_2026_10_text_after_a_table_went_on_in_its_paragraph() {
        let none = None;
        let joined = [
            none,
            Some(0),
            Some(1),
            none,
            Some(1),
            none,
            none,
            none,
            Some(4),
        ];
        assert_eq!(places(&doc(blocks()), false), joined);
    }

    #[test]
    fn a_split_paragraph_is_several_and_each_story_starts_at_0() {
        let mut split = para(&["split", "here"]);
        split.segments.push(Default::default());
        let mut ir = doc(vec![
            text(&["first"]),
            LoweredBlock::Paragraph(split),
            text(&["Grüße"]),
            text(&["second section"]),
        ]);
        let section = |first_block, story| LoweredSection {
            first_block,
            story,
            ..LoweredSection::default()
        };
        ir.sections = vec![section(0, 0), section(3, 1)];
        assert_eq!(places(&ir, true), [Some(0), None, Some(3), Some(0)]);
        assert_eq!(story_of(&ir, 3), 1);
    }

    #[test]
    fn a_cell_s_paragraph_is_listed_at_its_table() {
        let ir = doc(blocks());
        let at = At {
            block: 3,
            cell: Some((0, 1)),
        };
        assert_eq!(paragraph(&ir, at).map(plain).as_deref(), Some("Grüße"));
        assert!(paragraph(
            &ir,
            At {
                block: 3,
                cell: None
            }
        )
        .is_none());
        let all = paragraphs(&ir).map(|(at, _)| at.to_string());
        let first: Vec<String> = all.take(3).collect();
        assert_eq!(first, ["b0/c0/p0", "b0/c0/p1", "b1"]);
    }
}
