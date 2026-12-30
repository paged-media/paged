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

//! Pass 1 of the structure reader: the PDF's pages one after another, each
//! into frames of text and the drawing left over. A long document takes a
//! page at a time ([`Reading::step`]), so a caller with a window to keep
//! alive can stop between two.

use super::*;

/// The pages read, as the document is built from them.
pub(super) struct Pages {
    pub recipe: Recipe,
    pub plan: Vec<SpreadPlan>,
    pub report: Report,
    /// Words the document spells with a hyphen in mid-line: a hyphen at a
    /// line's end inside one of them is a hard hyphen, not hyphenation.
    pub hyphenated_words: BTreeSet<String>,
    pub fonts: FontTable,
    /// Per PDF page: what it draws besides the text read from it.
    pub read: HashMap<usize, VectorPage>,
    /// Per spread: its blocks (frames of text), each with its page.
    pub spread_blocks: Vec<Vec<(usize, Block)>>,
}

/// A PDF being read.
pub struct Reading {
    reader: vectors::Reader,
    pages: Pages,
    /// The pages still to read, last first: the spread, the PDF page and its
    /// offset on the spread.
    ahead: Vec<(usize, usize, f32)>,
}

impl Reading {
    /// Open `bytes` and plan its spreads; no page is read yet.
    pub fn begin(bytes: &[u8], recipe: Recipe) -> Result<Reading, Error> {
        let info = vectors::inspect(bytes)?;
        let n = info.pages.len();
        if n == 0 {
            return Err(Error::Build("the PDF has no pages".into()));
        }
        let (from, to) = match recipe.pages {
            Some([a, b]) => (a.max(1) - 1, b.min(n).max(1) - 1),
            None => (0, n - 1),
        };
        if from > to {
            return Err(Error::Build(format!(
                "the page range starts after page {n}, the PDF's last"
            )));
        }
        let sizes: Vec<(usize, f32, f32)> = (from..=to)
            .map(|i| (i, info.pages[i].width_pt, info.pages[i].height_pt))
            .collect();
        let reader = vectors::Reader::open(bytes)?;
        let pages = Pages::new(&reader, recipe, &sizes);
        let spreads = pages.plan.iter().enumerate();
        let mut ahead: Vec<(usize, usize, f32)> = spreads
            .flat_map(|(si, sp)| sp.pdf.iter().map(move |&(pdf, dx)| (si, pdf, dx)))
            .collect();
        ahead.reverse();
        Ok(Reading {
            reader,
            pages,
            ahead,
        })
    }

    /// How many pages are left to read.
    pub fn left(&self) -> usize {
        self.ahead.len()
    }

    /// Read the next page; `false` when there is none.
    pub fn step(&mut self) -> bool {
        let Some((si, pdf, dx)) = self.ahead.pop() else {
            return false;
        };
        let Ok(mut page) = self.reader.page(pdf, &ReadOptions::default()) else {
            self.pages.report.lose("page.unreadable", 1);
            return true;
        };
        for l in &page.losses {
            self.pages.report.lose(&l.code, l.count as u32);
        }
        self.pages.text(si, pdf, dx, &mut page);
        drop_read_text(&mut page.items);
        self.pages.read.insert(pdf, page);
        true
    }

    /// The document of the pages read.
    pub fn finish(self, book: &FontBook) -> Result<Reconstruction, Error> {
        build(self.pages, book)
    }
}

impl Pages {
    /// Nothing read yet of the pages `sizes` (their index in the file, their
    /// width and height).
    pub fn new(reader: &vectors::Reader, recipe: Recipe, sizes: &[(usize, f32, f32)]) -> Pages {
        let plan = plan_spreads(sizes, recipe.layout);
        Pages {
            fonts: FontTable {
                faces: reader.fonts(),
                ..FontTable::default()
            },
            report: Report {
                pdf_pages: sizes.len(),
                ..Report::default()
            },
            hyphenated_words: BTreeSet::new(),
            read: HashMap::new(),
            spread_blocks: plan.iter().map(|_| Vec::new()).collect(),
            recipe,
            plan,
        }
    }

    /// Read the text of `page`, the PDF's page `pdf` at `dx` on the spread
    /// `si`, into blocks. Its items are marked as text or as outlines.
    pub fn text(&mut self, si: usize, pdf: usize, dx: f32, page: &mut VectorPage) {
        let sp = &self.plan[si];
        if std::env::var("PAGED_PDF_DEBUG_ITEMS").ok() == Some((pdf + 1).to_string()) {
            dump_items(&page.items, 0);
        }
        if !self.recipe.outline_fonts.is_empty() {
            mark_outlined(
                &mut page.items,
                &self.fonts.faces,
                &self.recipe.outline_fonts,
            );
        }
        drop_off_page_text(&mut page.items, page.width_pt, page.height_pt);
        mark_unreadable(&mut page.items, &mut self.fonts);
        drop_repeated_text(&mut page.items, &mut HashSet::new());
        bake_image_masks(&mut page.items);
        // Glyphs by reading direction (tenths of a degree; 0 upright),
        // each turned direction read in its own axes.
        let mut by_turn: BTreeMap<i32, Vec<Glyph>> = BTreeMap::new();
        let mut order = 0u32;
        collect_glyphs(
            &page.items,
            dx,
            &mut self.fonts,
            &mut by_turn,
            &mut order,
            false,
        );
        let mut paint = Vec::new();
        painted(&page.items, dx, &mut paint);
        for (turn_key, glyphs) in by_turn {
            let turn = turn_key as f32 / 1800.0 * std::f32::consts::PI;
            // Page edges: a line does not run across one (the spine).
            let cuts: Vec<f32> = if turn_key == 0 {
                sp.pages.iter().flat_map(|p| [p.x, p.x + p.w]).collect()
            } else {
                Vec::new()
            };
            let lines = text::lines(glyphs, &cuts);
            for line in &lines {
                self.hyphenated_words
                    .extend(mid_line_compounds(&line.text()));
            }
            let groups: Vec<Vec<text::Line>> = text::blocks(lines)
                .into_iter()
                .flat_map(text::split_display)
                .flat_map(text::split_far)
                .flat_map(text::split_measures)
                .collect();
            let boxes: Vec<Vec<[f32; 4]>> = groups
                .iter()
                .map(|g| g.iter().map(text::line_box).collect())
                .collect();
            for (gi, b) in groups.into_iter().enumerate() {
                let others: Vec<[f32; 4]> = boxes
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != gi)
                    .flat_map(|(_, v)| v.iter().copied())
                    .collect();
                let mut block = text::build_block_among(b, &others, &paint);
                block.turn = turn;
                // The frame's centre on the spread (its axes turned back).
                let (lx, ly) = (
                    0.5 * (block.frame[0] + block.frame[2]),
                    0.5 * (block.frame[1] + block.frame[3]),
                );
                let cx = lx * turn.cos() - ly * turn.sin();
                let pi = sp
                    .pages
                    .iter()
                    .position(|p| cx >= p.x && cx < p.x + p.w)
                    .unwrap_or(if cx < 0.0 { 0 } else { sp.pages.len() - 1 });
                self.spread_blocks[si].push((pi, block));
            }
        }
    }
}

/// Leave out the text the reader took: of it the page keeps only what is
/// drawn as outlines, and a long document's glyph outlines are most of what
/// it would hold on to.
fn drop_read_text(items: &mut Vec<Item>) {
    items.retain_mut(|it| match it {
        Item::Group(g) => {
            drop_read_text(&mut g.items);
            true
        }
        Item::Text(t) => !t.is_live(),
        _ => true,
    });
}
