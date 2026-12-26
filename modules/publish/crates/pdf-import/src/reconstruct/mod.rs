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

//! The structure reader (publish ADR 660): a PDF read back into the
//! document it was set from — text frames of live text threaded across
//! pages, paragraph and character styles, swatches, masters carrying the
//! page numbers, facing spreads, and pictures in frames with their crops.
//!
//! Pipeline: every page is read once by the engine's interpreter
//! ([`crate::vectors`]); its glyphs become lines, frames and paragraphs
//! ([`text`]); items that repeat at one place on many pages become master
//! items; frames whose text runs on become threads; paragraphs that look
//! alike share a style ([`styles`]); everything else on the page — paths,
//! pictures, shadings, masks — is lowered as place-as-vectors lowers it
//! ([`crate::lower`]). A [`Recipe`] supplies what the page cannot say:
//! the fonts to set it in, names, and fixes.

pub mod fonts;
pub mod recipe;
mod styles;
mod text;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use kurbo::Affine;
use paged_model::{
    Bounds, CharacterRun, CharacterStyleDef, DesignMap, FirstBaselineOffset, FrameRef,
    Justification, Page, Paragraph, ParagraphStyleDef, PathAnchor, Polygon, Section, Spread,
    SpreadRef, Story, StoryRef, TextFrame, TextWrap, TextWrapMode, AUTO_PAGE_NUMBER_MARKER,
};
use paged_scene::{Document, ParsedMasterSpread, ParsedSpread, ParsedStory};
use serde::Serialize;

use crate::lower::{IdGen, Lowering, Palette, TextMode, TextPlan, IDENTITY};
use crate::vectors::ir::{Item, Paint, VectorPage};
use crate::vectors::{self, ReadOptions};
use crate::Error;

pub use fonts::FontBook;
pub use recipe::Recipe;

use styles::{CharKey, ParaKey, Styles};
use text::{Block, Para};

/// One glyph where the page sets it, in spread points (y down).
#[derive(Debug, Clone)]
pub struct Glyph {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub adv: f32,
    /// `adv` is the font's own, not an estimate.
    pub has_adv: bool,
    pub size: f32,
    pub hscale: f32,
    /// Index into the document's font table.
    pub font: u32,
    pub color: [u8; 3],
    /// Paint order of its run on the page.
    pub order: u32,
    /// A lowercase letter drawn as a capital (`Some(true)`, InDesign's
    /// All Caps) or as itself (`Some(false)`); `None` when the glyph
    /// cannot say (a capital, a digit, a space).
    pub caps: Option<bool>,
}

/// The document and what became of it.
pub struct Reconstruction {
    pub document: Document,
    pub report: Report,
}

/// What the reader made of the PDF, for the person who checks it.
#[derive(Debug, Default, Serialize)]
pub struct Report {
    pub pdf_pages: usize,
    pub pages: usize,
    pub spreads: usize,
    pub text_frames: usize,
    pub stories: usize,
    /// Links between frames (a story of n frames has n − 1).
    pub threads: usize,
    pub paragraphs: usize,
    pub paragraph_styles: Vec<StyleReport>,
    pub character_styles: Vec<String>,
    pub swatches: usize,
    pub masters: Vec<String>,
    /// Paragraphs carrying a local override of their style.
    pub paragraph_overrides: usize,
    pub fonts: Vec<FontReport>,
    /// What could not be carried exactly, by kind.
    pub losses: BTreeMap<String, u32>,
    /// Each document page's source: `[pdf page (1-based), x offset into
    /// it, width]` in points — what a comparison crops the PDF to.
    pub page_map: Vec<[f32; 3]>,
    /// Story id → per paragraph: the lines the PDF sets it in and its
    /// style's inferred name — what the engine's line breaks are held to.
    pub story_lines: BTreeMap<String, Vec<(u32, String, String)>>,
}

#[derive(Debug, Serialize)]
pub struct StyleReport {
    pub name: String,
    /// The name the reader gave it (what the recipe's `style_names` keys).
    pub inferred: String,
    /// Its first paragraph's opening words, and that paragraph's page.
    pub sample: String,
    pub page: usize,
    pub font: String,
    pub size: f32,
    pub leading: f32,
    pub tracking: f32,
    pub paragraphs: usize,
}

#[derive(Debug, Serialize)]
pub struct FontReport {
    pub postscript_name: String,
    pub family: String,
    pub style: String,
    /// The font book holds the family.
    pub available: bool,
    /// Characters the substitute has no glyph for.
    pub missing_chars: String,
    pub glyphs: usize,
}

/// Where a page sits.
#[derive(Debug, Clone)]
struct PagePlan {
    /// Left edge in spread coordinates.
    x: f32,
    w: f32,
    h: f32,
    left_side: bool,
}

#[derive(Debug, Clone)]
struct SpreadPlan {
    pages: Vec<PagePlan>,
    /// PDF pages drawn on this spread and the x offset from PDF page to
    /// spread coordinates.
    pdf: Vec<(usize, f32)>,
}

/// Read `bytes` into a native document.
pub fn reconstruct(
    bytes: &[u8],
    recipe: &Recipe,
    book: &FontBook,
) -> Result<Reconstruction, Error> {
    let info = vectors::inspect(bytes).map_err(|e| Error::Build(format!("{}: {e}", e.code())))?;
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
    let plan = plan_spreads(&sizes, recipe.layout);
    let mut report = Report {
        pdf_pages: sizes.len(),
        ..Report::default()
    };

    // Pass 1: read every page; its glyphs, in spread coordinates.
    let reader =
        vectors::Reader::open(bytes).map_err(|e| Error::Build(format!("{}: {e}", e.code())))?;
    // Words the document spells with a hyphen in mid-line: a hyphen at a
    // line's end inside one of them is a hard hyphen, not hyphenation.
    let mut hyphenated_words: BTreeSet<String> = BTreeSet::new();
    let mut fonts = FontTable {
        faces: reader.font_faces(),
        programs: reader.font_programs_by_key(),
        ..FontTable::default()
    };
    let mut read: HashMap<usize, VectorPage> = HashMap::new();
    // Per spread: its blocks (frames of text), each with its page.
    let mut spread_blocks: Vec<Vec<(usize, Block)>> = Vec::new();
    for sp in &plan {
        let mut blocks_here = Vec::new();
        for &(pdf, dx) in &sp.pdf {
            let page = match reader.page(pdf, &ReadOptions::default()) {
                Ok(p) => p,
                Err(e) => {
                    *report
                        .losses
                        .entry(format!("page.unreadable: {e}"))
                        .or_default() += 1;
                    continue;
                }
            };
            for l in &page.losses {
                *report.losses.entry(l.code.to_string()).or_default() += l.count as u32;
            }
            let mut page = page;
            if std::env::var("PAGED_PDF_DEBUG_ITEMS").ok() == Some((pdf + 1).to_string()) {
                dump_items(&page.items, 0);
            }
            if !recipe.outline_fonts.is_empty() {
                mark_outlined(&mut page.items, &fonts.faces, &recipe.outline_fonts);
            }
            drop_off_page_text(&mut page.items, page.width_pt, page.height_pt);
            mark_unreadable(&mut page.items, &mut fonts);
            drop_repeated_text(&mut page.items, &mut HashSet::new());
            bake_image_masks(&mut page.items);
            // Glyphs by reading direction (tenths of a degree; 0 upright),
            // each turned direction read in its own axes.
            let mut by_turn: BTreeMap<i32, Vec<Glyph>> = BTreeMap::new();
            let mut order = 0u32;
            collect_glyphs(&page.items, dx, &mut fonts, &mut by_turn, &mut order, false);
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
                    hyphenated_words.extend(mid_line_compounds(&line.text()));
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
                    blocks_here.push((pi, block));
                }
            }
            read.insert(pdf, page);
        }
        spread_blocks.push(blocks_here);
    }

    // Reading order (before anything keys on a block's index) within each spread: by page, then column, then top.
    for blocks in spread_blocks.iter_mut() {
        blocks.sort_by(|(pa, a), (pb, b)| {
            pa.cmp(pb)
                .then(
                    ((a.frame[0] / 24.0).floor() as i32).cmp(&((b.frame[0] / 24.0).floor() as i32)),
                )
                .then(
                    a.frame[1]
                        .partial_cmp(&b.frame[1])
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
        });
    }

    // One-line frames say nothing of their alignment; the page does.
    for (si, blocks) in spread_blocks.iter_mut().enumerate() {
        for (pi, b) in blocks.iter_mut() {
            let p = &plan[si].pages[*pi];
            if b.turn != 0.0 {
                continue;
            }
            text::place_single_line(b, p.x, p.w, p.left_side);
        }
    }

    // Line-end hyphens: kept where the word is a hyphenated compound.
    for blocks in spread_blocks.iter_mut() {
        for (_, b) in blocks.iter_mut() {
            for p in b.paras.iter_mut() {
                resolve_hyphens(p, &hyphenated_words);
            }
        }
    }

    // Masters: short text blocks that repeat at one place.
    let masters = if recipe.masters() {
        find_masters(&plan, &spread_blocks)
    } else {
        MasterPlan::default()
    };

    // Threads.
    let flat: Vec<(usize, usize)> = spread_blocks
        .iter()
        .enumerate()
        .flat_map(|(si, bs)| (0..bs.len()).map(move |bi| (si, bi)))
        .filter(|(si, bi)| !masters.is_master_block(*si, *bi))
        .collect();
    let mut next: HashMap<(usize, usize), (usize, usize)> = HashMap::new();
    if recipe.threads() {
        let mut taken: BTreeSet<(usize, usize)> = BTreeSet::new();
        for (k, &a) in flat.iter().enumerate() {
            let ba = &spread_blocks[a.0][a.1].1;
            if ba.turn != 0.0 {
                continue;
            }
            let Some(last) = ba.paras.last() else {
                continue;
            };
            if ba.lines.len() < 3 {
                continue;
            }
            // A story runs on through columns several words wide; frames
            // narrower than eight ems are a table's cells, each its own.
            let narrow = |b: &Block| {
                b.frame[2] - b.frame[0] < 8.0 * b.lines.first().map_or(10.0, |l| l.size)
            };
            if narrow(ba) {
                continue;
            }
            let ka = ParaKey::of(last);
            for &b in flat.iter().skip(k + 1) {
                if b.0 > a.0 + 1 {
                    break;
                }
                if taken.contains(&b) {
                    continue;
                }
                let bb = &spread_blocks[b.0][b.1].1;
                if bb.turn != 0.0 || narrow(bb) {
                    continue;
                }
                let first = &bb.paras[0];
                let kb = ParaKey::of(first);
                let same = ka.font == kb.font
                    && ka.size == kb.size
                    && ka.color == kb.color
                    && (ka.leading == 0 || kb.leading == 0 || ka.leading == kb.leading);
                if !same {
                    continue;
                }
                // Later in reading order: on a later page, or right of it.
                let later_page = b.0 > a.0 || spread_blocks[b.0][b.1].0 > spread_blocks[a.0][a.1].0;
                let right_of = bb.frame[0] > ba.frame[2] - 2.0;
                let below = bb.frame[1] > ba.lines.last().map_or(ba.frame[3], |l| l.baseline);
                if !(later_page || right_of || below) {
                    continue;
                }
                // A paragraph that runs on shows it over two lines at least,
                // or continues mid-sentence in the frame it runs into; a
                // one-line list item that ends unpunctuated does not, nor
                // does a story that ends (a frame that starts mid-sentence
                // continues another one).
                if last.open_end && last.n_lines >= 2 || first.open_start && !last.closed {
                    next.insert(a, b);
                    taken.insert(b);
                }
                break;
            }
        }
    }
    for [[pa, fa], [pb, fb]] in &recipe.links {
        if let (Some(a), Some(b)) = (
            ordinal(&plan, &spread_blocks, &masters, *pa, *fa),
            ordinal(&plan, &spread_blocks, &masters, *pb, *fb),
        ) {
            next.insert(a, b);
        }
    }
    for [[pa, fa], _] in &recipe.unlinks {
        if let Some(a) = ordinal(&plan, &spread_blocks, &masters, *pa, *fa) {
            next.remove(&a);
        }
    }
    let has_prev: BTreeSet<(usize, usize)> = next.values().copied().collect();

    // Styles over every paragraph (master items included).
    let all_blocks: Vec<&Block> = spread_blocks
        .iter()
        .flat_map(|bs| bs.iter().map(|(_, b)| b))
        .collect();
    let all_paras: Vec<&Para> = spread_blocks
        .iter()
        .flat_map(|bs| bs.iter().flat_map(|(_, b)| b.paras.iter()))
        .collect();
    // A style's name starts with its face's style ("Medium"), and with its
    // family too when the document sets more than one.
    let families: BTreeSet<String> = (0..fonts.names.len() as u32)
        .filter(|f| fonts.counts[*f as usize] > 0)
        .map(|f| fonts.choice(f, recipe).0)
        .collect();
    let font_style = |f: u32| {
        let (fam, sty) = fonts.choice(f, recipe);
        if families.len() > 1 {
            format!("{fam} {sty}")
        } else {
            sty
        }
    };
    let mut styles = styles::infer(&all_paras, &font_style);
    let mut char_uses: Vec<(CharKey, usize)> = Vec::new();
    for p in &all_paras {
        let pk = ParaKey::of(p);
        let key = styles.paragraph.get(&pk).map(|_| pk).unwrap_or(pk);
        for r in &p.runs {
            if let Some(ck) = CharKey::of(r, &key) {
                char_uses.push((ck, r.text.chars().count()));
            }
        }
    }
    styles.character = styles::infer_chars(&char_uses, &font_style);
    spacing(&mut styles, &all_blocks);
    // Tracking per style (the metric fit), before any story is built.
    let tracked: Vec<(ParaKey, f32)> = styles
        .paragraph
        .iter()
        .map(|(k, s)| {
            (
                *k,
                style_tracking(k, &s.name, &styles, &all_blocks, &fonts, recipe, book),
            )
        })
        .collect();
    for (k, t) in tracked {
        if let Some(s) = styles.paragraph.get_mut(&k) {
            s.tracking = recipe.tracking.get(&s.name).copied().unwrap_or(t);
        }
    }
    let metrics = MetricsCache::default();

    // Pass 2: build the document.
    let mut ids = IdGen::new();
    let mut palette = Palette::new();
    let mut stories: Vec<ParsedStory> = Vec::new();
    let mut spreads: Vec<ParsedSpread> = Vec::new();
    let mut page_ids: Vec<String> = Vec::new();
    let mut frame_ids: HashMap<(usize, usize), String> = HashMap::new();
    let mut story_of: HashMap<(usize, usize), usize> = HashMap::new();

    // Master spreads first: their ids are what pages name.
    let mut master_spreads: HashMap<String, ParsedMasterSpread> = HashMap::new();
    let mut master_ids: Vec<String> = Vec::new();
    for (mi, m) in masters.masters.iter().enumerate() {
        let id = format!("pdfm{}", mi + 1);
        let mut spread = Spread {
            self_id: Some(id.clone()),
            item_transform: Some(IDENTITY),
            ..Spread::default()
        };
        let sp = &plan[m.spread];
        for (k, p) in sp.pages.iter().enumerate() {
            spread.pages.push(page_of(&mut ids, p, k, None));
        }
        for &bi in &m.blocks {
            let block = &spread_blocks[m.spread][bi].1;
            let story = story_from(
                &[block],
                &styles,
                &fonts,
                recipe,
                book,
                &metrics,
                &mut palette,
                m.folios.get(&bi).map(Vec::as_slice),
            );
            let sid = ids.id("pdfs");
            let fid = ids.id("pdft");
            let tf = text_frame(&fid, &sid, block, false, 0.0);
            spread.text_frames.push(tf);
            spread
                .frames_in_order
                .push(FrameRef::TextFrame(spread.text_frames.len() - 1));
            stories.push(ParsedStory {
                src: format!("Stories/Story_{sid}.xml"),
                self_id: sid,
                story,
            });
        }
        let name = format!("{}-Master", (b'A' + mi as u8) as char);
        master_spreads.insert(
            id.clone(),
            ParsedMasterSpread {
                src: format!("MasterSpreads/MasterSpread_{id}.xml"),
                self_id: id.clone(),
                spread,
                name: Some(name.clone()),
            },
        );
        master_ids.push(id);
        report.masters.push(name);
    }

    let mut doc_page = 0usize;
    for (si, sp) in plan.iter().enumerate() {
        let sid = ids.id("spread");
        let mut spread = Spread {
            self_id: Some(sid),
            item_transform: Some(IDENTITY),
            ..Spread::default()
        };
        let master = masters
            .spread_master
            .get(&si)
            .map(|&m| master_ids[m].clone());
        for (k, p) in sp.pages.iter().enumerate() {
            doc_page += 1;
            // The PDF page under this page: the one whose span covers it.
            // The PDF page this page starts in: of those it starts at or
            // after, the nearest (a facing spread of two single PDF pages
            // takes the right page from the second, not an offset into the
            // first).
            if let Some(&(pdf, dx)) = sp
                .pdf
                .iter()
                .filter(|(_, dx)| p.x - dx >= -0.5 && p.x - dx < p.w * 1.5)
                .min_by(|a, b| {
                    (p.x - a.1)
                        .partial_cmp(&(p.x - b.1))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
            {
                report.page_map.push([(pdf + 1) as f32, p.x - dx, p.w]);
            }
            let mut page = page_of(&mut ids, p, k, master.clone());
            page.name = Some(doc_page.to_string());
            page_ids.push(page.self_id.clone().unwrap_or_default());
            spread.pages.push(page);
        }
        // Graphics: lowered as place-as-vectors lowers them, text left out.
        for &(pdf, dx) in &sp.pdf {
            let Some(vp) = read.get(&pdf) else { continue };
            let items: Vec<Item> = vp
                .items
                .iter()
                .filter(|it| !masters.is_master_graphic(si, pdf, it))
                .cloned()
                .collect();
            let mut low = Lowering::new(
                &mut spread,
                &mut stories,
                &mut palette,
                &mut ids,
                Affine::translate((dx as f64, 0.0)),
                TextPlan {
                    frames: Vec::new(),
                    missing_fonts: Default::default(),
                    mode: TextMode::Skip,
                },
            );
            let roots = low.items(&items);
            for (code, n) in &low.losses {
                *report.losses.entry(code.to_string()).or_default() += n;
            }
            spread.frames_in_order.extend(roots);
        }
        // Text frames, on top.
        for (bi, (_, block)) in spread_blocks[si].iter().enumerate() {
            if masters.is_master_block(si, bi) {
                continue;
            }
            let fid = ids.id("pdft");
            let threaded_on = next.contains_key(&(si, bi));
            let story_ix = if has_prev.contains(&(si, bi)) {
                None
            } else {
                // Head of its story: build the whole chain's story.
                let mut chain = vec![(si, bi)];
                while let Some(n) = next.get(chain.last().unwrap()) {
                    if chain.contains(n) {
                        break;
                    }
                    chain.push(*n);
                }
                let blocks: Vec<&Block> = chain
                    .iter()
                    .map(|(s, b)| &spread_blocks[*s][*b].1)
                    .collect();
                let story = story_from(
                    &blocks,
                    &styles,
                    &fonts,
                    recipe,
                    book,
                    &metrics,
                    &mut palette,
                    None,
                );
                let lines_by_para = para_lines(&blocks, &styles);
                report.paragraphs += story.paragraphs.len();
                report.paragraph_overrides += story
                    .paragraphs
                    .iter()
                    .filter(|p| {
                        p.space_before.is_some()
                            || p.space_after.is_some()
                            || p.first_line_indent.is_some()
                    })
                    .count();
                let st = ids.id("pdfs");
                report.story_lines.insert(st.clone(), lines_by_para);
                stories.push(ParsedStory {
                    src: format!("Stories/Story_{st}.xml"),
                    self_id: st,
                    story,
                });
                let ix = stories.len() - 1;
                for c in &chain {
                    story_of.insert(*c, ix);
                }
                Some(ix)
            };
            let ix = story_ix.or_else(|| story_of.get(&(si, bi)).copied());
            let Some(ix) = ix else { continue };
            let story_id = stories[ix].self_id.clone();
            let page_h = plan[si].pages.first().map_or(0.0, |p| p.h);
            let room = room_below(&spread_blocks[si], bi, page_h);
            let tf = text_frame(&fid, &story_id, block, threaded_on, room);
            frame_ids.insert((si, bi), fid);
            spread.text_frames.push(tf);
            spread
                .frames_in_order
                .push(FrameRef::TextFrame(spread.text_frames.len() - 1));
            report.text_frames += 1;
            // What the frame's lines wrap round (an upright frame's).
            if block.turn == 0.0 {
                for boxes in &block.wraps {
                    spread.polygons.push(wrap_shape(ids.id("pdfw"), boxes));
                    spread
                        .frames_in_order
                        .push(FrameRef::Polygon(spread.polygons.len() - 1));
                }
            }
        }
        spreads.push(ParsedSpread {
            src: format!(
                "Spreads/Spread_{}.xml",
                spread.self_id.clone().unwrap_or_default()
            ),
            spread,
        });
    }
    // Thread links: a frame names the next one.
    for ps in spreads.iter_mut() {
        for tf in ps.spread.text_frames.iter_mut() {
            let Some(id) = tf.self_id.clone() else {
                continue;
            };
            let key = frame_ids.iter().find(|(_, v)| **v == id).map(|(k, _)| *k);
            if let Some(k) = key {
                if let Some(n) = next.get(&k) {
                    tf.next_text_frame = frame_ids.get(n).cloned();
                }
            }
        }
    }
    report.threads = next.len();
    report.stories = stories.len();

    // Swatch names: InDesign's own spelling for an unnamed RGB colour,
    // unless the recipe names it.
    name_swatches(&mut palette, recipe);

    // Styles into the style sheet.
    let mut sheet = paged_model::StyleSheet::default();
    // Each style from its own key (one with a measured leading), not from
    // a one-line paragraph's key folded into it.
    let mut keyed: Vec<(&ParaKey, &styles::ParaStyle)> = styles.paragraph.iter().collect();
    keyed.sort_by_key(|(k, _)| k.leading == 0);
    for (k, s) in keyed {
        let id = format!("ParagraphStyle/{}", s.name);
        if sheet.paragraph_styles.contains_key(&id) {
            continue;
        }
        let name = recipe
            .style_names
            .get(&s.name)
            .cloned()
            .unwrap_or(s.name.clone());
        let (family, fstyle) = fonts.choice(k.font, recipe);
        let tracking = s.tracking;
        let hyphenate = all_paras.iter().any(|p| {
            p.hyphenated
                && styles
                    .paragraph
                    .get(&ParaKey::of(p))
                    .is_some_and(|ps| ps.name == s.name)
        });
        let (sample, page) = spread_blocks
            .iter()
            .enumerate()
            .find_map(|(si, bs)| {
                bs.iter().find_map(|(pi, b)| {
                    b.paras
                        .iter()
                        .find(|p| {
                            styles
                                .paragraph
                                .get(&ParaKey::of(p))
                                .is_some_and(|ps| ps.name == s.name)
                        })
                        .map(|p| {
                            let first_page: usize =
                                plan[..si].iter().map(|sp| sp.pages.len()).sum::<usize>() + pi + 1;
                            (
                                p.runs
                                    .iter()
                                    .map(|r| r.text.as_str())
                                    .collect::<String>()
                                    .chars()
                                    .take(60)
                                    .collect::<String>(),
                                first_page,
                            )
                        })
                })
            })
            .unwrap_or_default();
        report.paragraph_styles.push(StyleReport {
            name: name.clone(),
            inferred: s.name.clone(),
            sample,
            page,
            font: format!("{family} {fstyle}"),
            size: k.size_pt(),
            leading: s.leading,
            tracking,
            paragraphs: all_paras.iter().filter(|p| ParaKey::of(p) == *k).count(),
        });
        sheet.paragraph_styles.insert(
            id.clone(),
            ParagraphStyleDef {
                self_id: id,
                name: Some(name),
                font: Some(family),
                font_style: Some(fstyle),
                point_size: Some(k.size_pt()),
                leading: Some(s.leading),
                fill_color: Some(palette.color_id(rgb01(k.color))),
                tracking: Some(tracking),
                justification: Some(justification(k.align)),
                first_line_indent: Some(k.first_indent as f32 / 10.0),
                left_indent: Some(k.left_indent as f32 / 10.0),
                space_before: Some(s.space_before),
                space_after: Some(s.space_after),
                hyphenation: Some(hyphenate),
                horizontal_scale: {
                    let sc = fonts.scale(k.font, recipe);
                    (sc != 1.0).then_some(sc * 100.0)
                },
                capitalization: k.caps.then(|| "AllCaps".to_string()),
                ..Default::default()
            },
        );
    }
    for (k, name) in &styles.character {
        let id = format!("CharacterStyle/{name}");
        let (family, fstyle) = k.font.map(|f| fonts.choice(f, recipe)).unzip();
        report.character_styles.push(name.clone());
        sheet.character_styles.insert(
            id.clone(),
            CharacterStyleDef {
                self_id: id,
                name: Some(name.clone()),
                font: family,
                font_style: fstyle,
                point_size: k.size.map(|s| s as f32 / 10.0),
                fill_color: k.color.map(|c| palette.color_id(rgb01(c))),
                baseline_shift: k.shift.map(|s| s as f32 / 10.0),
                horizontal_scale: k.hscale.map(|h| h as f32).or_else(|| {
                    k.font
                        .map(|f| fonts.scale(f, recipe))
                        .filter(|s| *s != 1.0)
                        .map(|s| s * 100.0)
                }),
                capitalization: k
                    .caps
                    .map(|c| if c { "AllCaps" } else { "Normal" }.to_string()),
                ..Default::default()
            },
        );
    }
    // The rows' "No Break" styles the stories use: the plain one, and each
    // character style's variant based on it.
    let mut no_break = BTreeSet::new();
    for st in &stories {
        for p in &st.story.paragraphs {
            for r in &p.runs {
                if let Some(cs) = &r.character_style {
                    if cs.ends_with(NO_BREAK) {
                        no_break.insert(cs.clone());
                    }
                }
            }
        }
    }
    for id in no_break {
        let name = id.trim_start_matches("CharacterStyle/").to_string();
        let based_on = name
            .strip_suffix(&format!(" {NO_BREAK}"))
            .map(|b| format!("CharacterStyle/{b}"));
        report.character_styles.push(name.clone());
        sheet.character_styles.insert(
            id.clone(),
            CharacterStyleDef {
                self_id: id,
                name: Some(name),
                based_on,
                no_break: Some(true),
                ..Default::default()
            },
        );
    }
    spacing_variants(&mut stories, &mut sheet);
    let uncovered = cover_missing(&mut stories, &mut sheet, book);
    name_swatches(&mut palette, recipe);
    report.swatches = palette.graphic.colors.len();
    report.fonts = fonts.report(recipe, book);
    // What the fonts lack and the coverage pass could not set otherwise.
    for f in report.fonts.iter_mut() {
        f.missing_chars.retain(|c| uncovered.contains(&c));
    }

    // Sections: one, numbered as the folios say.
    let start = masters
        .page_offset
        .map(|o| (1 - o).max(1) as usize)
        .unwrap_or(1);
    let mut sections = vec![Section {
        self_id: "Section/pdf1".to_string(),
        page_start: page_ids.first().cloned(),
        continue_numbering: false,
        start_at: Some(1),
        numbering_style: paged_model::NumberingStyle::Arabic,
        section_prefix: None,
        marker: None,
        include_prefix: false,
    }];
    if start > 1 && start <= page_ids.len() {
        sections.push(Section {
            self_id: "Section/pdf2".to_string(),
            page_start: page_ids.get(start - 1).cloned(),
            continue_numbering: false,
            start_at: Some(1),
            numbering_style: paged_model::NumberingStyle::Arabic,
            section_prefix: None,
            marker: None,
            include_prefix: false,
        });
    }
    for (page, at) in &recipe.sections {
        if let Some(pid) = page_ids.get(page.saturating_sub(1)) {
            sections.retain(|s| s.page_start.as_deref() != Some(pid.as_str()));
            sections.push(Section {
                self_id: format!("Section/pdfr{page}"),
                page_start: Some(pid.clone()),
                continue_numbering: false,
                start_at: Some((*at).max(1) as u32),
                numbering_style: paged_model::NumberingStyle::Arabic,
                section_prefix: None,
                marker: None,
                include_prefix: false,
            });
        }
    }

    report.pages = page_ids.len();
    report.spreads = spreads.len();
    let designmap = DesignMap {
        spreads: spreads
            .iter()
            .map(|s| SpreadRef { src: s.src.clone() })
            .collect(),
        stories: stories
            .iter()
            .map(|s| StoryRef { src: s.src.clone() })
            .collect(),
        master_spreads: master_spreads.values().map(|m| m.src.clone()).collect(),
        document_name: Some(recipe.name.clone().unwrap_or_else(|| "Imported PDF".into())),
        sections,
        document_preference: paged_model::DocumentPreference {
            page_width: plan.first().and_then(|s| s.pages.first()).map(|p| p.w),
            page_height: plan.first().and_then(|s| s.pages.first()).map(|p| p.h),
            facing_pages: Some(plan.iter().any(|s| s.pages.len() == 2)),
            overprint_black: Some(false), // a PDF says per object (engine ADR 1357)
            ..Default::default()
        },
        ..Default::default()
    };
    let mut document = Document {
        designmap,
        palette: palette.graphic,
        spreads,
        stories,
        master_spreads,
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: sheet,
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    };
    compact_images(&mut document);
    document.rebuild_indexes();
    Ok(Reconstruction { document, report })
}

fn rgb01(c: [u8; 3]) -> [f32; 3] {
    [
        c[0] as f32 / 255.0,
        c[1] as f32 / 255.0,
        c[2] as f32 / 255.0,
    ]
}

fn justification(align: u8) -> Justification {
    match align {
        1 => Justification::CenterAlign,
        2 => Justification::RightAlign,
        3 => Justification::LeftJustified,
        _ => Justification::LeftAlign,
    }
}

fn page_of(ids: &mut IdGen, p: &PagePlan, _k: usize, master: Option<String>) -> Page {
    Page {
        self_id: Some(ids.id("page")),
        bounds: Bounds {
            top: 0.0,
            left: 0.0,
            bottom: p.h,
            right: p.w,
        },
        applied_master: master.clone(),
        item_transform: Some([1.0, 0.0, 0.0, 1.0, p.x, 0.0]),
        master_page_transform: master.as_ref().map(|_| IDENTITY),
        override_list: Vec::new(),
        name: None,
        show_master_items: Some(true),
        canvas_origin: None,
    }
}

/// How far below a block's last baseline its column is free of other text,
/// down to the page's foot: the room a story's last frame may take. Other
/// pictures do not count (a frame's text over a picture is how the page
/// sets a caption).
fn room_below(blocks: &[(usize, Block)], bi: usize, page_h: f32) -> f32 {
    let b = &blocks[bi].1;
    if b.turn != 0.0 {
        return 0.0;
    }
    let base = b.lines.last().map_or(0.0, |l| l.baseline);
    let [l, _, r, _] = b.frame;
    let mut room = page_h - base;
    for (j, (_, o)) in blocks.iter().enumerate() {
        let [ol, ot, or, _] = o.frame;
        if j == bi || o.turn != 0.0 || or <= l || ol >= r || ot < base - 0.1 {
            continue;
        }
        room = room.min(ot - base);
    }
    room.max(0.0)
}

/// What a frame's lines wrap round, as they saw it (`text::find_wraps`):
/// an unpainted shape of one box per line whose contour wraps text, so
/// the lines keep the room they had and an edit reflows round the same
/// obstacle.
fn wrap_shape(id: String, boxes: &[[f32; 4]]) -> Polygon {
    let mut anchors = Vec::new();
    let mut starts = Vec::new();
    let (mut l, mut t, mut r, mut b) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for &[x0, y0, x1, y1] in boxes {
        starts.push(anchors.len());
        for p in [(x0, y0), (x1, y0), (x1, y1), (x0, y1)] {
            anchors.push(PathAnchor {
                anchor: p,
                left: p,
                right: p,
            });
        }
        (l, t, r, b) = (l.min(x0), t.min(y0), r.max(x1), b.max(y1));
    }
    let mut opens = vec![false; boxes.len()];
    // One contour takes the canonical single form (no starts, no flags).
    if boxes.len() == 1 {
        starts.clear();
        opens.clear();
    }
    Polygon {
        item_transform: Some(IDENTITY),
        anchors,
        subpath_starts: starts,
        subpath_open: opens,
        stroke_weight: Some(0.0),
        text_wrap: Some(TextWrap {
            mode: TextWrapMode::ContourTextWrap,
            offsets: [0.0; 4],
            invert: None,
            contour_type: None,
            include_inside_edges: None,
            side: None,
            apply_to_master_page_only: None,
        }),
        ..Polygon::new(
            id,
            Bounds {
                top: t,
                left: l,
                bottom: b,
                right: r,
            },
        )
    }
}

/// A block's frame: its box, its first baseline fixed where the PDF has it.
fn text_frame(id: &str, story: &str, b: &Block, threaded_on: bool, room: f32) -> TextFrame {
    let [l, t, r, _] = b.frame;
    let last = b.lines.last().unwrap();
    let lead = b
        .paras
        .last()
        .and_then(|p| p.leading)
        .unwrap_or(1.2 * last.size);
    // A frame the story runs on from ends just under its last line, so
    // the next line goes on; a frame that ends its story keeps a line's
    // room, so a face a little wider than the original does not overset,
    // and up to three where the column below is free of other text.
    let bottom = if threaded_on {
        last.baseline + (0.5 * lead).max(0.3 * last.size)
    } else {
        let free = (room - 0.3 * last.size).min(3.0 * lead);
        last.baseline + (lead + 0.3 * last.size).max(free)
    };
    let (c, s) = (b.turn.cos(), b.turn.sin());
    TextFrame {
        // A turned frame: its bounds in its own axes, turned onto the
        // spread.
        item_transform: Some(if b.turn == 0.0 {
            IDENTITY
        } else {
            [c, s, -s, c, 0.0, 0.0]
        }),
        first_baseline_offset: Some(FirstBaselineOffset::FixedHeight),
        minimum_first_baseline_offset: Some(b.first_baseline),
        inset_spacing: Some([0.0; 4]),
        ..TextFrame::new(
            id.to_string(),
            Some(story.to_string()),
            Bounds {
                top: t,
                left: l,
                bottom,
                right: r,
            },
        )
    }
}

/// The character style that keeps a table's row on one line.
const NO_BREAK: &str = "No Break";

/// The story of a chain of blocks: their paragraphs, a paragraph cut by a
/// frame break joined back into one.
#[allow(clippy::too_many_arguments)]
fn story_from(
    blocks: &[&Block],
    styles: &Styles,
    fonts: &FontTable,
    recipe: &Recipe,
    book: &FontBook,
    metrics: &MetricsCache,
    palette: &mut Palette,
    folio: Option<&[usize]>,
) -> Story {
    let mut story = Story::default();
    // Optical margin alignment where the page hangs its punctuation, sized
    // like InDesign's (the body's point size).
    if let Some(b) = blocks.iter().find(|b| b.optical) {
        story.optical_margin_alignment = true;
        story.optical_margin_size = b.lines.first().map_or(12.0, |l| l.size);
    }
    let mut join_next = false;
    for b in blocks {
        for (pi, p) in b.paras.iter().enumerate() {
            let key = ParaKey::of(p);
            let style = styles.paragraph.get(&key);
            let mut runs: Vec<CharacterRun> = Vec::new();
            // Runs of digits counted across the paragraph's runs.
            let mut digit_k = 0usize;
            // A row of a table (one line, reached by tabs) never wraps, in
            // any of its runs: a substitute face a little wider than the
            // columns' gaps runs past the frame's edge instead of breaking
            // the row (its label as much as its figures).
            let row = p.n_lines == 1
                && !b.tabs.is_empty()
                && p.runs.iter().any(|r| r.text.contains('\t'));
            for r in &p.runs {
                let ck = CharKey::of(r, &key);
                let mut text = r.text.clone();
                if let Some(page_runs) = folio {
                    text = folio_text(&text, page_runs, &mut digit_k);
                }
                // A row keeps to its line through a character style, "No
                // Break" or the run's own style's "… No Break" variant,
                // not a local override on every run.
                let base = ck.and_then(|k| styles.character.get(&k));
                let character_style = match (row, base) {
                    (true, Some(n)) => Some(format!("CharacterStyle/{n} {NO_BREAK}")),
                    (true, None) => Some(format!("CharacterStyle/{NO_BREAK}")),
                    (false, b) => b.map(|n| format!("CharacterStyle/{n}")),
                };
                runs.push(CharacterRun {
                    character_style,
                    text,
                    ..Default::default()
                });
            }
            let _ = (fonts, recipe);
            if join_next && pi == 0 {
                if let Some(prev) = story.paragraphs.last_mut() {
                    if let Some(lr) = prev.runs.last_mut() {
                        if !lr.text.ends_with('-') && !lr.text.ends_with(' ') {
                            lr.text.push(' ');
                        }
                    }
                    // The paragraph's own tracking runs on with it.
                    let t = prev.runs.first().and_then(|r| r.tracking);
                    let mut runs = runs;
                    for r in runs.iter_mut() {
                        if r.tracking.is_none() {
                            r.tracking = t;
                        }
                    }
                    prev.runs.extend(runs);
                    continue;
                }
            }
            let mut para = Paragraph {
                paragraph_style: style.map(|s| format!("ParagraphStyle/{}", s.name)),
                runs,
                ..Default::default()
            };
            // A tabbed row takes its block's tab stops, measured from the
            // frame's left edge.
            if !b.tabs.is_empty() && para.runs.iter().any(|r| r.text.contains('\t')) {
                let fl = b.frame[0];
                para.tab_list = b
                    .tabs
                    .iter()
                    .map(|t| paged_model::TabStop {
                        position: (t.x - fl).max(0.0),
                        alignment: Some(
                            if t.decimal {
                                "CharacterAlign"
                            } else if t.right {
                                "RightAlign"
                            } else {
                                "LeftAlign"
                            }
                            .to_string(),
                        ),
                        alignment_character: t.decimal.then(|| ".".to_string()),
                        leader: None,
                    })
                    .collect();
            }
            if let Some(s) = style {
                let mut sb = if pi == 0 { 0.0 } else { p.space_before };
                // A one-line paragraph closer to the one above than its
                // style's leading: the page set it on a tighter leading.
                if p.leading.is_none() {
                    if let Some(d) = p.from_prev {
                        if d < s.leading - 0.15 {
                            for r in para.runs.iter_mut() {
                                r.leading = Some(d);
                            }
                            sb = 0.0;
                        } else if pi > 0 {
                            sb = d - s.leading;
                        }
                    }
                }
                // The gap the styles give: the previous paragraph's space
                // after and this one's space before.
                let after_prev = if pi > 0 {
                    b.paras
                        .get(pi - 1)
                        .and_then(|q| styles.paragraph.get(&ParaKey::of(q)))
                        .map_or(0.0, |q| q.space_after)
                } else {
                    0.0
                };
                if pi > 0 && (sb - (after_prev + s.space_before)).abs() > 0.75 {
                    if sb + 0.75 < after_prev {
                        // Tighter than the paragraph above leaves: that
                        // paragraph's space after is what is local here.
                        if let Some(prev) = story.paragraphs.last_mut() {
                            prev.space_after = Some((sb - s.space_before).max(0.0));
                        }
                        if s.space_before > 0.0 && sb < s.space_before {
                            para.space_before = Some(0.0);
                        }
                    } else {
                        para.space_before = Some((sb - after_prev).max(0.0));
                    }
                }
                // A paragraph the recipe tracks on its own.
                let opening: String = para
                    .runs
                    .iter()
                    .map(|r| r.text.as_str())
                    .collect::<String>()
                    .chars()
                    .take(48)
                    .collect();
                let own = recipe.paragraph_tracking.get(&opening).copied();
                if let Some(t) = own {
                    for r in para.runs.iter_mut() {
                        r.tracking = Some(t);
                    }
                }
                // Display type tracked as its own line wants: a heading's
                // letters differ from the style's other headings', and one
                // style tracking cannot fit both (body text is held by the
                // line fit instead).
                if own.is_none() && p.dominant.1 >= 14.0 && recipe.metric_fit() {
                    if let Some(t) = metrics.para_fit(p, &key, fonts, recipe, book) {
                        if (t - s.tracking).abs() > 12.0 {
                            for r in para.runs.iter_mut() {
                                r.tracking = Some(t.round());
                            }
                        }
                    }
                }
                // One-line paragraphs keep the style's leading; a measured
                // leading that differs is local.
                if let Some(l) = p.leading {
                    if (l - s.leading).abs() > 0.15 {
                        for r in para.runs.iter_mut() {
                            r.leading = Some(l);
                        }
                    }
                }
            }
            let _ = palette.graphic.colors.len();
            story.paragraphs.push(para);
        }
        join_next = b.paras.last().is_some_and(|p| p.open_end);
    }
    story
}

/// The runs of digits in `t`, in order.
fn digit_runs(t: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut in_num = false;
    for ch in t.chars() {
        if ch.is_ascii_digit() {
            if !in_num {
                out.push(String::new());
                in_num = true;
            }
            out.last_mut().unwrap().push(ch);
        } else {
            in_num = false;
        }
    }
    out
}

/// A folio with its page number (the runs of digits `runs` names) as the
/// page-number marker; its other numbers stay.
/// `k` counts the runs of digits before `t` in its paragraph.
fn folio_text(t: &str, runs: &[usize], k: &mut usize) -> String {
    let mut out = String::new();
    let mut in_num = false;
    for ch in t.chars() {
        if ch.is_ascii_digit() {
            if !in_num {
                in_num = true;
                if runs.contains(k) {
                    out.push(AUTO_PAGE_NUMBER_MARKER);
                }
                *k += 1;
            }
            if !runs.contains(&(*k - 1)) {
                out.push(ch);
            }
        } else {
            in_num = false;
            out.push(ch);
        }
    }
    out
}

/// A style's tracking: the PDF's, plus what makes the substitute set the
/// style's lines where the PDF sets them. The mean fit matches the style's
/// text width overall; the line fit then keeps it inside what every line
/// allows — no line may run past its frame, and no soft break may close
/// up because the next word now fits.
fn style_tracking(
    k: &ParaKey,
    name: &str,
    styles: &Styles,
    blocks: &[&Block],
    fonts: &FontTable,
    recipe: &Recipe,
    book: &FontBook,
) -> f32 {
    let mine: Vec<(&Para, &Block)> = blocks
        .iter()
        .flat_map(|b| b.paras.iter().map(move |p| (p, *b)))
        .filter(|(p, _)| {
            styles
                .paragraph
                .get(&ParaKey::of(p))
                .is_some_and(|s| s.name == name)
        })
        .collect();
    let n: usize = mine.iter().map(|(p, _)| p.adv_n).sum();
    let orig: f32 = mine.iter().map(|(p, _)| p.adv_em).sum();
    // The PDF's tracking: its paragraphs' measured letter spacing,
    // weighted by their glyphs, to the nearest 5.
    let base = if n == 0 {
        0.0
    } else {
        let t: f32 = mine
            .iter()
            .map(|(p, _)| p.tracking * p.adv_n as f32)
            .sum::<f32>()
            / n as f32;
        (t / 5.0).round() * 5.0
    };
    if !recipe.metric_fit() || n == 0 {
        return base;
    }
    let (family, style) = fonts.choice(k.font, recipe);
    let caps = |s: &str| {
        if k.caps {
            s.to_uppercase()
        } else {
            s.to_string()
        }
    };
    let chars: String = caps(
        &mine
            .iter()
            .map(|(p, _)| p.chars.as_str())
            .collect::<String>(),
    );
    let all_line_chars: String = mine
        .iter()
        .flat_map(|(p, _)| {
            p.fit_lines
                .iter()
                .map(|l| caps(&l.text) + l.next_word.as_deref().unwrap_or(""))
        })
        .collect();
    let Some(m) = book.metrics(
        &family,
        &style,
        chars.chars().chain(all_line_chars.chars()).chain([' ']),
    ) else {
        return base;
    };
    let scale = fonts.scale(k.font, recipe);
    let sub: f32 = chars
        .chars()
        .map(|c| m.advance(c).unwrap_or(0.5))
        .sum::<f32>()
        * scale;
    let fit = base + (orig - sub) / n as f32 * 1000.0;
    // The other faces the style's lines mix in (a character style's), each
    // measured over the lines' text.
    let mut others: HashMap<u32, Option<fonts::Metrics>> = HashMap::new();
    for (p, _) in &mine {
        for l in &p.fit_lines {
            for (_, f) in &l.segments {
                if *f != k.font && !others.contains_key(f) {
                    let (fam, sty) = fonts.choice(*f, recipe);
                    let probe = all_line_chars.chars().chain([' ']);
                    others.insert(*f, book.metrics(&fam, &sty, probe));
                }
            }
        }
    }

    // The line fit: t ≤ hi (no line overruns its frame), t > lo (no soft
    // break closes up).
    let width_em = |l: &text::FitLine, extra: Option<&str>| -> (f32, usize) {
        let mut w = 0.0;
        let mut n = 0;
        for (seg, f) in &l.segments {
            let mm = if *f == k.font {
                Some(&m)
            } else {
                others.get(f).and_then(|o| o.as_ref())
            };
            let sc = fonts.scale(*f, recipe);
            for c in caps(seg).chars() {
                w += mm
                    .and_then(|mm| mm.advance(c))
                    .or_else(|| m.advance(c))
                    .unwrap_or(0.5)
                    * sc;
                n += 1;
            }
        }
        if let Some(e) = extra {
            for c in caps(e).chars() {
                w += m.advance(c).unwrap_or(0.5) * scale;
                n += 1;
            }
        }
        (w, n)
    };
    // Justified lines are set by the composer's spacing, not by their
    // natural width (a justified line squeezes its word spaces): they take
    // the mean fit alone. Ragged lines bound it — robustly, by the 3rd and
    // 97th percentile of what the lines allow, so one odd line (a frame
    // read too narrow) does not set a whole style's tracking.
    let mut his: Vec<f32> = Vec::new();
    let mut los: Vec<f32> = Vec::new();
    for (p, b) in &mine {
        if p.align == text::Align::Justify {
            continue;
        }
        let [fl, _, fr, _] = b.frame;
        for l in &p.fit_lines {
            let avail = match p.align {
                text::Align::Center => fr - fl,
                text::Align::Right => l.x1 - fl,
                _ => fr - l.x0,
            };
            let (w, cnt) = width_em(l, None);
            if cnt == 0 || l.size <= 0.0 {
                continue;
            }
            let per = cnt as f32 * l.size / 1000.0;
            his.push((avail - 0.75 - w * l.size) / per);
            if let Some(nw) = &l.next_word {
                let (w2, cnt2) = width_em(l, Some(&format!(" {nw}")));
                let per2 = cnt2 as f32 * l.size / 1000.0;
                los.push((avail + 0.75 - w2 * l.size) / per2);
            }
        }
    }
    let pct = |v: &mut Vec<f32>, q: f32| -> Option<f32> {
        if v.is_empty() {
            return None;
        }
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let i = ((v.len() - 1) as f32 * q).round() as usize;
        Some(v[i])
    };
    let hi = pct(&mut his, 0.03).unwrap_or(f32::MAX);
    let lo = pct(&mut los, 0.97).unwrap_or(f32::MIN);
    if std::env::var_os("PAGED_PDF_DEBUG_FIT").is_some() {
        eprintln!(
            "fit {:?} {family} {style} {}: base {base} fit {fit:.1} lo {lo:.1} hi {hi:.1}",
            k.size_pt(),
            k.caps
        );
    }
    let t = if hi == f32::MAX {
        fit
    } else if lo < hi {
        let margin = ((hi - lo) * 0.25).min(5.0);
        fit.clamp(lo + margin, hi - margin)
    } else {
        // No tracking satisfies every line: never run past a frame.
        hi
    };
    t.clamp(-150.0, 250.0).round()
}

fn name_swatches(palette: &mut Palette, recipe: &Recipe) {
    for (id, c) in palette.graphic.colors.iter_mut() {
        if c.name.is_some() {
            continue;
        }
        let key = id.trim_start_matches("Color/").to_string();
        let name = recipe.swatch_names.get(&key).cloned().unwrap_or_else(|| {
            let v = &c.value;
            format!("R={} G={} B={}", v[0] as u8, v[1] as u8, v[2] as u8)
        });
        c.name = Some(name);
    }
}

/// The fonts the page names, interned.
#[derive(Default)]
struct FontTable {
    /// The file's fonts by the interpreter's key.
    faces: HashMap<u128, vectors::ir::FontFace>,
    /// Embedded font programs by the same key, and the text their glyph
    /// names give (for glyphs the PDF maps to none), read once each.
    programs: HashMap<u128, Vec<u8>>,
    named: HashMap<(u128, u32), Option<String>>,
    names: Vec<String>,
    index: HashMap<String, u32>,
    counts: Vec<usize>,
    chars: Vec<BTreeSet<char>>,
}

impl FontTable {
    /// The text the font program's name for a glyph gives (`s.sc` is an
    /// s), read once per glyph.
    fn named_text(&mut self, key: u128, gid: u32) -> Option<String> {
        let programs = &self.programs;
        self.named
            .entry((key, gid))
            .or_insert_with(|| {
                programs
                    .get(&key)
                    .and_then(|p| vectors::glyph_name_text(p, gid))
            })
            .clone()
    }
    fn intern(&mut self, name: &str) -> u32 {
        if let Some(&i) = self.index.get(name) {
            return i;
        }
        let i = self.names.len() as u32;
        self.names.push(name.to_string());
        self.index.insert(name.to_string(), i);
        self.counts.push(0);
        self.chars.push(BTreeSet::new());
        i
    }
    /// The family and style the recipe sets this font in, or what its
    /// PostScript name spells.
    fn choice(&self, f: u32, recipe: &Recipe) -> (String, String) {
        let ps = &self.names[f as usize];
        if let Some(c) = recipe.fonts.get(ps) {
            return (c.family.clone(), c.style.clone());
        }
        let (fam, sty) = match ps.split_once('-') {
            Some((a, b)) => (a.to_string(), b.to_string()),
            None => (ps.clone(), "Regular".to_string()),
        };
        let fam = fam.trim_end_matches("MT").trim_end_matches("PS");
        (split_camel(fam), split_camel(&sty))
    }
    /// The horizontal scale the recipe sets this font at (1 = 100 %).
    fn scale(&self, f: u32, recipe: &Recipe) -> f32 {
        recipe
            .fonts
            .get(&self.names[f as usize])
            .and_then(|c| c.scale)
            .map_or(1.0, |s| s / 100.0)
    }

    fn report(&self, recipe: &Recipe, book: &FontBook) -> Vec<FontReport> {
        let mut out = Vec::new();
        for (i, ps) in self.names.iter().enumerate() {
            let (family, style) = self.choice(i as u32, recipe);
            let available = book.has_family(&family);
            let missing = book
                .metrics(&family, &style, self.chars[i].iter().copied())
                .map(|m| m.missing.into_iter().collect::<String>())
                .unwrap_or_default();
            out.push(FontReport {
                postscript_name: ps.clone(),
                family,
                style,
                available,
                missing_chars: missing,
                glyphs: self.counts[i],
            });
        }
        out
    }
}

fn split_camel(s: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = s.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        if i > 0 && c.is_uppercase() && chars[i - 1].is_lowercase() {
            out.push(' ');
        }
        out.push(c);
    }
    out
}

/// Walk the page's items for its glyphs (not those inside a soft mask).
fn collect_glyphs(
    items: &[Item],
    dx: f32,
    fonts: &mut FontTable,
    out: &mut BTreeMap<i32, Vec<Glyph>>,
    order: &mut u32,
    in_mask: bool,
) {
    for it in items {
        match it {
            Item::Group(g) => {
                collect_glyphs(&g.items, dx, fonts, out, order, in_mask);
            }
            Item::Text(t) if !in_mask && (!t.rotated || t.turn.is_some()) && !t.outline => {
                let turn = if t.rotated {
                    t.turn.unwrap_or(0.0)
                } else {
                    0.0
                };
                let turn_key = (turn / std::f32::consts::PI * 1800.0).round() as i32;
                let turn = turn_key as f32 / 1800.0 * std::f32::consts::PI;
                let (cos, sin) = (turn.cos(), turn.sin());
                *order += 1;
                let face = t
                    .font_key
                    .and_then(|k| fonts.faces.get(&k).cloned())
                    .or_else(|| t.face.clone().filter(|f| !f.postscript_name.is_empty()));
                let name = face
                    .as_ref()
                    .map(|f| f.postscript_name.clone())
                    .or_else(|| t.font_name.clone().map(|n| vectors::strip_subset(&n)))
                    .unwrap_or_else(|| "Unknown".to_string());
                let font = fonts.intern(&name);
                let color = match &t.fill {
                    Some(Paint::Solid { rgb, .. }) => {
                        rgb.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
                    }
                    _ => [0, 0, 0],
                };
                for g in &t.glyphs {
                    fonts.counts[font as usize] += 1;
                    // No text from the PDF: the font program's name for the
                    // glyph (`s.sc` is an s).
                    let from_name = match (g.text.is_empty(), g.gid, t.font_key) {
                        (true, Some(gid), Some(key)) => fonts.named_text(key, gid),
                        _ => None,
                    };
                    // A "space" with ink is a symbol its font maps to a
                    // space (InDesign's separators): a small dot on the
                    // x-height's middle is a middle dot, a larger one a bullet.
                    let mut g = g.clone();
                    if let Some(t) = from_name {
                        g.text = t;
                    }
                    // A ligature the PDF names by its presentation form (ﬀ,
                    // ﬁ, ﬂ …) is its letters: the composer forms ligatures
                    // from the face, and a substitute may not carry the form.
                    if g.text
                        .chars()
                        .any(|c| ('\u{FB00}'..='\u{FB06}').contains(&c))
                    {
                        g.text = g
                            .text
                            .chars()
                            .map(|c| match c {
                                '\u{FB00}' => "ff".to_string(),
                                '\u{FB01}' => "fi".to_string(),
                                '\u{FB02}' => "fl".to_string(),
                                '\u{FB03}' => "ffi".to_string(),
                                '\u{FB04}' => "ffl".to_string(),
                                '\u{FB05}' | '\u{FB06}' => "st".to_string(),
                                c => c.to_string(),
                            })
                            .collect();
                    }
                    if !g.text.is_empty() && g.text.trim().is_empty() {
                        if let (Some(top), Some(bottom)) = (g.ink_top, g.ink_bottom) {
                            let h = top - bottom;
                            let mid = 0.5 * (top + bottom);
                            if h > 0.02 && (0.1..0.7).contains(&mid) {
                                g.text = if h < 0.3 { "·" } else { "•" }.to_string();
                            }
                        }
                    }
                    // x-height letters only: their ink says capital or not.
                    let caps = match (g.text.chars().next(), g.ink_top) {
                        (Some(c), Some(top))
                            if g.text.chars().count() == 1 && "acemnorsuvwxz".contains(c) =>
                        {
                            Some(top > 0.6)
                        }
                        _ => None,
                    };
                    for ch in g.text.chars() {
                        fonts.chars[font as usize].insert(ch);
                    }
                    // Into the run's own axes: along its reading direction
                    // and down its lines.
                    let (px, py) = (g.x + dx, g.y);
                    out.entry(turn_key).or_default().push(Glyph {
                        text: g.text.clone(),
                        x: px * cos + py * sin,
                        y: -px * sin + py * cos,
                        adv: g.advance.unwrap_or(0.5 * g.size),
                        has_adv: g.advance.is_some(),
                        size: g.size,
                        hscale: g.hscale,
                        font,
                        color,
                        order: *order,
                        caps,
                    });
                }
            }
            _ => {}
        }
    }
}

/// Pair the PDF's pages into spreads.
fn plan_spreads(sizes: &[(usize, f32, f32)], layout: recipe::Layout) -> Vec<SpreadPlan> {
    use recipe::Layout;
    let Some(&(_, w0, _)) = sizes.first() else {
        return Vec::new();
    };
    let page_w = sizes.iter().map(|s| s.1).fold(f32::MAX, f32::min);
    let wide = sizes.iter().filter(|s| s.1 > page_w * 1.8).count();
    let layout = match layout {
        Layout::Auto if wide * 2 >= sizes.len() && wide > 0 => Layout::Spreads,
        Layout::Auto => Layout::Single,
        l => l,
    };
    let _ = w0;
    let mut out = Vec::new();
    match layout {
        Layout::Spreads => {
            let last = sizes.len() - 1;
            for (k, &(pdf, w, h)) in sizes.iter().enumerate() {
                if w > page_w * 1.8 {
                    let half = 0.5 * w;
                    out.push(SpreadPlan {
                        pages: vec![
                            PagePlan {
                                x: -half,
                                w: half,
                                h,
                                left_side: true,
                            },
                            PagePlan {
                                x: 0.0,
                                w: half,
                                h,
                                left_side: false,
                            },
                        ],
                        pdf: vec![(pdf, -half)],
                    });
                } else if k == last && k > 0 {
                    out.push(SpreadPlan {
                        pages: vec![PagePlan {
                            x: -w,
                            w,
                            h,
                            left_side: true,
                        }],
                        pdf: vec![(pdf, -w)],
                    });
                } else {
                    out.push(SpreadPlan {
                        pages: vec![PagePlan {
                            x: 0.0,
                            w,
                            h,
                            left_side: false,
                        }],
                        pdf: vec![(pdf, 0.0)],
                    });
                }
            }
        }
        Layout::Facing => {
            let mut k = 0;
            while k < sizes.len() {
                let (pdf, w, h) = sizes[k];
                if k == 0 {
                    out.push(SpreadPlan {
                        pages: vec![PagePlan {
                            x: 0.0,
                            w,
                            h,
                            left_side: false,
                        }],
                        pdf: vec![(pdf, 0.0)],
                    });
                    k += 1;
                } else if k + 1 < sizes.len() {
                    let (pdf2, w2, h2) = sizes[k + 1];
                    out.push(SpreadPlan {
                        pages: vec![
                            PagePlan {
                                x: -w,
                                w,
                                h,
                                left_side: true,
                            },
                            PagePlan {
                                x: 0.0,
                                w: w2,
                                h: h2,
                                left_side: false,
                            },
                        ],
                        pdf: vec![(pdf, -w), (pdf2, 0.0)],
                    });
                    k += 2;
                } else {
                    out.push(SpreadPlan {
                        pages: vec![PagePlan {
                            x: -w,
                            w,
                            h,
                            left_side: true,
                        }],
                        pdf: vec![(pdf, -w)],
                    });
                    k += 1;
                }
            }
        }
        Layout::Single | Layout::Auto => {
            for &(pdf, w, h) in sizes {
                out.push(SpreadPlan {
                    pages: vec![PagePlan {
                        x: 0.0,
                        w,
                        h,
                        left_side: false,
                    }],
                    pdf: vec![(pdf, 0.0)],
                });
            }
        }
    }
    out
}

/// Which blocks and graphics are master items, and which master each
/// spread takes.
#[derive(Default)]
struct MasterPlan {
    masters: Vec<MasterDef>,
    /// Spread → master index.
    spread_master: HashMap<usize, usize>,
    /// (spread, block) pairs drawn by a master.
    blocks: BTreeSet<(usize, usize)>,
    /// Page number − document page index, as the folios say.
    page_offset: Option<i32>,
}

struct MasterDef {
    /// The spread whose blocks the master copies.
    spread: usize,
    blocks: Vec<usize>,
    /// Those of them that carry the page number, with which of their runs
    /// of digits it is (the run that changes from page to page); a number
    /// every page repeats (an issue, a year) stays text.
    folios: BTreeMap<usize, Vec<usize>>,
}

impl MasterPlan {
    fn is_master_block(&self, si: usize, bi: usize) -> bool {
        self.blocks.contains(&(si, bi))
    }
    fn is_master_graphic(&self, _si: usize, _pdf: usize, _it: &Item) -> bool {
        false
    }
}

/// A block's place-and-content signature: side, position, text with its
/// digits as `#`, face and size.
fn signature(page: &PagePlan, b: &Block) -> Option<String> {
    if b.lines.len() > 2 || b.paras.len() > 2 || b.turn != 0.0 {
        return None;
    }
    let t: String = b
        .lines
        .iter()
        .map(|l| l.text())
        .collect::<Vec<_>>()
        .join("|");
    if t.chars().count() > 80 || t.trim().is_empty() {
        return None;
    }
    let norm: String = t
        .chars()
        .map(|c| if c.is_ascii_digit() { '#' } else { c })
        .collect::<String>();
    // A run of digits is one number however many it has.
    let mut squashed = String::new();
    for c in norm.chars() {
        if c == '#' && squashed.ends_with('#') {
            continue;
        }
        squashed.push(c);
    }
    let (font, size, color) = b.lines[0].dominant();
    // Position relative to the page; folios that sit on the outside edge
    // move with their width, so a right-aligned folio is keyed on its right.
    let x = if t.chars().all(|c| c.is_ascii_digit() || c.is_whitespace()) && !page.left_side {
        b.lines[0].x1 - page.x
    } else {
        b.lines[0].x0 - page.x
    };
    Some(format!(
        "{}|{:.0}|{:.0}|{}|{}|{:.1}|{:?}",
        page.left_side as u8,
        (x / 8.0).round(),
        (b.lines[0].baseline / 8.0).round(),
        squashed,
        font,
        size,
        color
    ))
}

fn find_masters(plan: &[SpreadPlan], spread_blocks: &[Vec<(usize, Block)>]) -> MasterPlan {
    // How many pages carry each signature.
    let mut count: HashMap<String, usize> = HashMap::new();
    let mut sigs: Vec<Vec<(usize, String)>> = Vec::new();
    for (si, blocks) in spread_blocks.iter().enumerate() {
        let mut here = Vec::new();
        for (bi, (pi, b)) in blocks.iter().enumerate() {
            if let Some(s) = signature(&plan[si].pages[*pi], b) {
                here.push((bi, s));
            }
        }
        if std::env::var_os("PAGED_PDF_DEBUG").is_some() {
            for (bi, (pi, b)) in blocks.iter().enumerate() {
                eprintln!(
                    "spread {si} page {pi} block {bi} frame {:?} sig {:?} text {:?}",
                    b.frame.map(|v| v.round()),
                    here.iter().find(|(x, _)| *x == bi).map(|(_, s)| s),
                    b.lines
                        .iter()
                        .map(|l| l.text())
                        .collect::<Vec<_>>()
                        .join(" / ")
                        .chars()
                        .take(60)
                        .collect::<String>()
                );
            }
        }
        let uniq: BTreeSet<&String> = here.iter().map(|(_, s)| s).collect();
        for s in uniq {
            *count.entry(s.clone()).or_default() += 1;
        }
        sigs.push(here);
    }
    let n_spreads = plan.len().max(1);
    let threshold = (n_spreads as f32 * 0.2).ceil().max(3.0) as usize;
    let repeat: BTreeSet<String> = count
        .into_iter()
        .filter(|(_, c)| *c >= threshold)
        .map(|(s, _)| s)
        .collect();
    // Spreads grouped by the set of repeated items they carry.
    let mut variants: BTreeMap<Vec<String>, Vec<usize>> = BTreeMap::new();
    for (si, here) in sigs.iter().enumerate() {
        let mut set: Vec<String> = here
            .iter()
            .filter(|(_, s)| repeat.contains(s))
            .map(|(_, s)| s.clone())
            .collect();
        set.sort();
        set.dedup();
        if !set.is_empty() {
            variants.entry(set).or_default().push(si);
        }
    }
    let mut plan_out = MasterPlan::default();
    let mut ranked: Vec<(Vec<String>, Vec<usize>)> = variants.into_iter().collect();
    ranked.sort_by_key(|b| std::cmp::Reverse(b.1.len()));
    for (set, spreads) in ranked {
        if spreads.len() < 2 || plan_out.masters.len() >= 8 {
            continue;
        }
        // The master copies a spread with both pages when it can.
        let model = *spreads
            .iter()
            .max_by_key(|&&s| plan[s].pages.len())
            .unwrap();
        let blocks: Vec<usize> = sigs[model]
            .iter()
            .filter(|(_, s)| set.contains(s))
            .map(|(bi, _)| *bi)
            .collect();
        // A repeated item's number is a page number when it differs from
        // spread to spread.
        let numbers_of = |s: usize, sig: &str| -> Option<Vec<String>> {
            sigs[s].iter().find(|(_, x)| x == sig).and_then(|(bi, _)| {
                let runs = digit_runs(&spread_blocks[s][*bi].1.lines[0].text());
                (!runs.is_empty()).then_some(runs)
            })
        };
        let folios: BTreeMap<usize, Vec<usize>> = sigs[model]
            .iter()
            .filter(|(_, sig)| set.contains(sig))
            .filter_map(|(bi, sig)| {
                let all: Vec<Vec<String>> =
                    spreads.iter().filter_map(|&s| numbers_of(s, sig)).collect();
                let n = all.first()?.len();
                let varying: Vec<usize> = (0..n)
                    .filter(|&k| {
                        let values: BTreeSet<&String> =
                            all.iter().filter_map(|runs| runs.get(k)).collect();
                        values.len() >= 2
                    })
                    .collect();
                (!varying.is_empty()).then_some((*bi, varying))
            })
            .collect();
        let mi = plan_out.masters.len();
        plan_out.masters.push(MasterDef {
            spread: model,
            blocks,
            folios,
        });
        for &s in &spreads {
            plan_out.spread_master.insert(s, mi);
            for (bi, sig) in &sigs[s] {
                if set.contains(sig) {
                    plan_out.blocks.insert((s, *bi));
                }
            }
        }
    }
    // The folio's offset: the number a page shows minus its index.
    let mut offsets: HashMap<i32, usize> = HashMap::new();
    let mut doc_page = 0i32;
    for (si, sp) in plan.iter().enumerate() {
        for (pi, _) in sp.pages.iter().enumerate() {
            doc_page += 1;
            for (bi, (bpi, b)) in spread_blocks[si].iter().enumerate() {
                if *bpi != pi || !plan_out.blocks.contains(&(si, bi)) {
                    continue;
                }
                let t = b.lines[0].text();
                if let Ok(v) = t.trim().parse::<i32>() {
                    *offsets.entry(v - doc_page).or_default() += 1;
                }
            }
        }
    }
    plan_out.page_offset = offsets.into_iter().max_by_key(|(_, c)| *c).map(|(o, _)| o);
    plan_out
}

/// The block a recipe ordinal names: 1-based document page, 0-based frame
/// in reading order on it.
fn ordinal(
    plan: &[SpreadPlan],
    spread_blocks: &[Vec<(usize, Block)>],
    masters: &MasterPlan,
    page: usize,
    frame: usize,
) -> Option<(usize, usize)> {
    let mut doc_page = 0;
    for (si, sp) in plan.iter().enumerate() {
        for pi in 0..sp.pages.len() {
            doc_page += 1;
            if doc_page == page {
                return spread_blocks[si]
                    .iter()
                    .enumerate()
                    .filter(|(bi, (bpi, _))| *bpi == pi && !masters.is_master_block(si, *bi))
                    .nth(frame)
                    .map(|(bi, _)| (si, bi));
            }
        }
    }
    None
}

/// The gap a paragraph keeps above it beyond its leading, as the page shows
/// it (a one-line paragraph tighter than its style's leading keeps none).
fn effective_space(p: &Para, style_leading: f32) -> f32 {
    match (p.leading, p.from_prev) {
        (None, Some(d)) if d < style_leading - 0.15 => 0.0,
        (None, Some(d)) => d - style_leading,
        _ => p.space_before,
    }
}

/// Space before and after per style. A style's space before is the gap
/// between two of its paragraphs; a style that is never followed by
/// itself (a heading) leaves its air as space after: the gap to the next
/// paragraph beyond that one's space before.
fn spacing(styles: &mut Styles, blocks: &[&Block]) {
    let name_of = |p: &Para| {
        styles
            .paragraph
            .get(&ParaKey::of(p))
            .map(|s| s.name.clone())
    };
    let lead_of = |p: &Para| {
        styles
            .paragraph
            .get(&ParaKey::of(p))
            .map_or(1.2 * p.dominant.1, |s| s.leading)
    };
    // Each gap weighs as much text as the paragraph below it sets: the
    // style keeps the gap most of its text sits at (a body's paragraphs
    // set close outweigh its short ones set apart), so the fewest
    // characters carry a spacing of their own.
    let weight = |p: &Para| p.runs.iter().map(|r| r.text.chars().count()).sum::<usize>() as f32;
    let mut same: HashMap<String, Vec<(f32, f32)>> = HashMap::new();
    for b in blocks {
        for w in b.paras.windows(2) {
            if let (Some(a), Some(c)) = (name_of(&w[0]), name_of(&w[1])) {
                if a == c {
                    same.entry(a)
                        .or_default()
                        .push((effective_space(&w[1], lead_of(&w[1])), weight(&w[1])));
                }
            }
        }
    }
    let before: HashMap<String, f32> = same
        .into_iter()
        .map(|(k, v)| (k, weighted_mode(&v)))
        .collect();
    let mut after: HashMap<String, Vec<(f32, f32)>> = HashMap::new();
    for b in blocks {
        for w in b.paras.windows(2) {
            if let (Some(a), Some(c)) = (name_of(&w[0]), name_of(&w[1])) {
                if a != c && !before.contains_key(&a) {
                    let sb = before.get(&c).copied().unwrap_or(0.0);
                    after
                        .entry(a)
                        .or_default()
                        .push((effective_space(&w[1], lead_of(&w[1])) - sb, weight(&w[0])));
                }
            }
        }
    }
    let after: HashMap<String, f32> = after
        .into_iter()
        .map(|(k, v)| (k, weighted_mode(&v)))
        .collect();
    // A style never set twice in a row (a sub-heading between paragraphs)
    // takes its space before from the gap above it, beyond what the
    // paragraph above leaves.
    let mut before2: HashMap<String, Vec<(f32, f32)>> = HashMap::new();
    for b in blocks {
        for w in b.paras.windows(2) {
            if let (Some(a), Some(c)) = (name_of(&w[0]), name_of(&w[1])) {
                if a != c && !before.contains_key(&c) {
                    let sa = after.get(&a).copied().unwrap_or(0.0);
                    before2
                        .entry(c)
                        .or_default()
                        .push((effective_space(&w[1], lead_of(&w[1])) - sa, weight(&w[1])));
                }
            }
        }
    }
    let mut before = before;
    for (k, v) in before2 {
        before.insert(k, weighted_mode(&v));
    }
    for s in styles.paragraph.values_mut() {
        s.space_before = before.get(&s.name).copied().unwrap_or(0.0);
        s.space_after = after.get(&s.name).copied().unwrap_or(0.0);
    }
}

/// The family and style a run is set in: its character style's, else its
/// paragraph style's, each through the styles it is based on.
fn run_font(
    sheet: &paged_model::StyleSheet,
    para_style: Option<&str>,
    char_style: Option<&str>,
) -> Option<(String, String)> {
    let mut cs = char_style.and_then(|id| sheet.character_styles.get(id));
    let (mut family, mut style) = (None, None);
    for _ in 0..16 {
        let Some(c) = cs else { break };
        family = family.or(c.font.clone());
        style = style.or(c.font_style.clone());
        cs = c
            .based_on
            .as_deref()
            .and_then(|id| sheet.character_styles.get(id));
    }
    let mut ps = para_style.and_then(|id| sheet.paragraph_styles.get(id));
    for _ in 0..16 {
        let Some(p) = ps else { break };
        family = family.or(p.font.clone());
        style = style.or(p.font_style.clone());
        ps = p
            .based_on
            .as_deref()
            .and_then(|id| sheet.paragraph_styles.get(id));
    }
    Some((family?, style.unwrap_or_else(|| "Regular".to_string())))
}

/// The same character in another spelling a font is likelier to have.
fn equivalents(ch: char) -> &'static [&'static str] {
    match ch {
        '\u{2011}' => &["\u{2010}", "-"],
        '\u{2010}' => &["-"],
        '\u{201F}' => &["\u{201C}", "\""],
        '\u{201B}' => &["\u{2018}", "'"],
        '\u{215B}' => &["1\u{2044}8", "1/8"],
        '\u{215C}' => &["3\u{2044}8", "3/8"],
        '\u{215D}' => &["5\u{2044}8", "5/8"],
        '\u{215E}' => &["7\u{2044}8", "7/8"],
        '\u{2153}' => &["1\u{2044}3", "1/3"],
        '\u{2154}' => &["2\u{2044}3", "2/3"],
        _ => &[],
    }
}

/// Characters a run's font has no glyph for: an equivalent spelling the
/// font has (a non-breaking hyphen as a hyphen, ⅛ as 1⁄8), else the
/// character in a font of the document's that has it, through a character
/// style naming that font (based on the run's own). Returns what stays
/// uncovered.
fn cover_missing(
    stories: &mut [ParsedStory],
    sheet: &mut paged_model::StyleSheet,
    book: &FontBook,
) -> BTreeSet<char> {
    let mut has: HashMap<(String, String, char), bool> = HashMap::new();
    let mut has_char = |family: &str, style: &str, ch: char| -> bool {
        *has.entry((family.to_string(), style.to_string(), ch))
            .or_insert_with(|| {
                book.metrics(family, style, [ch])
                    .is_some_and(|m| !m.missing.contains(&ch))
            })
    };
    let mut holders: HashMap<char, Option<String>> = HashMap::new();
    let mut new_styles: BTreeMap<String, paged_model::CharacterStyleDef> = BTreeMap::new();
    let mut uncovered = BTreeSet::new();
    for st in stories.iter_mut() {
        for p in st.story.paragraphs.iter_mut() {
            let ps = p.paragraph_style.clone();
            let mut runs = Vec::with_capacity(p.runs.len());
            for r in p.runs.drain(..) {
                let Some((family, style)) =
                    run_font(sheet, ps.as_deref(), r.character_style.as_deref())
                else {
                    runs.push(r);
                    continue;
                };
                if !book.has_family(&family)
                    || r.text
                        .chars()
                        .all(|c| c.is_control() || has_char(&family, &style, c))
                {
                    runs.push(r);
                    continue;
                }
                // Pieces of the run: its own font's, and each fallback's.
                let mut pieces: Vec<(Option<String>, String)> = Vec::new();
                for c in r.text.chars() {
                    let (font, text) = if c.is_control() || has_char(&family, &style, c) {
                        (None, c.to_string())
                    } else if let Some(e) = equivalents(c)
                        .iter()
                        .find(|e| e.chars().all(|x| has_char(&family, &style, x)))
                    {
                        (None, e.to_string())
                    } else {
                        let holder = holders
                            .entry(c)
                            .or_insert_with(|| {
                                let mut fams = book.families_with(c);
                                fams.sort_by_key(|f| !f.starts_with("Noto Sans"));
                                fams.into_iter().next()
                            })
                            .clone();
                        if holder.is_none() {
                            uncovered.insert(c);
                        }
                        (holder, c.to_string())
                    };
                    match pieces.last_mut() {
                        Some((f, t)) if *f == font => t.push_str(&text),
                        _ => pieces.push((font, text)),
                    }
                }
                for (font, text) in pieces {
                    let mut piece = r.clone();
                    piece.text = text;
                    if let Some(fam) = font {
                        let base = r
                            .character_style
                            .as_deref()
                            .map(|id| id.trim_start_matches("CharacterStyle/").to_string());
                        let name = match &base {
                            Some(b) => format!("{b} {fam}"),
                            None => fam.clone(),
                        };
                        let id = format!("CharacterStyle/{name}");
                        new_styles.entry(id.clone()).or_insert_with(|| {
                            paged_model::CharacterStyleDef {
                                self_id: id.clone(),
                                name: Some(name.clone()),
                                based_on: r.character_style.clone(),
                                font: Some(fam.clone()),
                                font_style: Some("Regular".to_string()),
                                ..Default::default()
                            }
                        });
                        piece.character_style = Some(id);
                    }
                    runs.push(piece);
                }
            }
            p.runs = runs;
        }
    }
    for (id, def) in new_styles {
        sheet.character_styles.entry(id).or_insert(def);
    }
    uncovered
}

/// The value most weight sits at, in quarter points (gaps within 0.75 pt
/// of each other count as one, as the paragraphs read them): the heaviest
/// cluster's weighted mean, never below 0.
fn weighted_mode(v: &[(f32, f32)]) -> f32 {
    let mut q: Vec<(f32, f32)> = v
        .iter()
        .map(|(x, w)| (((x * 4.0).round() / 4.0).max(0.0), w.max(1.0)))
        .collect();
    q.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    let mut best = (0.0f32, 0.0f32);
    for &(c, _) in &q {
        let near: Vec<&(f32, f32)> = q.iter().filter(|(x, _)| (x - c).abs() <= 0.75).collect();
        let w: f32 = near.iter().map(|(_, w)| w).sum();
        if w > best.1 + 1e-3 {
            let mean = near.iter().map(|(x, w)| x * w).sum::<f32>() / w;
            best = ((mean * 4.0).round() / 4.0, w);
        }
    }
    best.0
}

/// Paragraphs that keep a spacing or a leading of their own, grouped by
/// style and values: the largest groups become variants of their style
/// (based on it, named for what they change), until what stays local is
/// under 1 % of the text. A designer sets a body "Space Before 12" style
/// once, not 400 paragraphs' space before.
fn spacing_variants(stories: &mut [ParsedStory], sheet: &mut paged_model::StyleSheet) {
    type Key = (String, Option<i32>, Option<i32>, Option<i32>);
    let q = |v: f32| (v * 4.0).round() as i32;
    let key_of = |p: &Paragraph| -> Option<Key> {
        let style = p.paragraph_style.clone()?;
        let leading = p
            .runs
            .first()
            .and_then(|r| r.leading)
            .filter(|l| p.runs.iter().all(|r| r.leading == Some(*l)));
        let k = (
            style,
            p.space_before.map(q),
            p.space_after.map(q),
            leading.map(q),
        );
        (k.1.is_some() || k.2.is_some() || k.3.is_some()).then_some(k)
    };
    let chars = |p: &Paragraph| p.runs.iter().map(|r| r.text.chars().count()).sum::<usize>();
    let mut total = 0usize;
    let mut groups: BTreeMap<Key, usize> = BTreeMap::new();
    for st in stories.iter() {
        for p in &st.story.paragraphs {
            let n = chars(p);
            total += n;
            if let Some(k) = key_of(p) {
                *groups.entry(k).or_default() += n;
            }
        }
    }
    let mut order: Vec<(Key, usize)> = groups.into_iter().collect();
    order.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut local: usize = order.iter().map(|(_, n)| n).sum();
    let mut variants: HashMap<Key, String> = HashMap::new();
    for (k, n) in order {
        if local * 100 < total {
            break;
        }
        let Some(base) = sheet.paragraph_styles.get(&k.0) else {
            continue;
        };
        let pt = |v: i32| {
            let x = v as f32 / 4.0;
            if x.fract() == 0.0 {
                format!("{x:.0}")
            } else {
                format!("{x}")
            }
        };
        let mut name = base.name.clone().unwrap_or_default();
        if let Some(v) = k.1 {
            name.push_str(&format!(" Space Before {}", pt(v)));
        }
        if let Some(v) = k.2 {
            name.push_str(&format!(" Space After {}", pt(v)));
        }
        if let Some(v) = k.3 {
            name.push_str(&format!(" Leading {}", pt(v)));
        }
        let id = format!("ParagraphStyle/{name}");
        sheet.paragraph_styles.insert(
            id.clone(),
            ParagraphStyleDef {
                self_id: id.clone(),
                name: Some(name),
                based_on: Some(k.0.clone()),
                space_before: k.1.map(|v| v as f32 / 4.0),
                space_after: k.2.map(|v| v as f32 / 4.0),
                leading: k.3.map(|v| v as f32 / 4.0),
                ..Default::default()
            },
        );
        variants.insert(k, id);
        local -= n;
    }
    for st in stories.iter_mut() {
        for p in st.story.paragraphs.iter_mut() {
            let Some(id) = key_of(p).and_then(|k| variants.get(&k)) else {
                continue;
            };
            p.paragraph_style = Some(id.clone());
            p.space_before = None;
            p.space_after = None;
            for r in p.runs.iter_mut() {
                r.leading = None;
            }
        }
    }
}

/// Opaque photographs as JPEG. The reader decodes an image the engine
/// cannot take as it stands (an ICC-based JPEG, a CMYK one) to a lossless
/// PNG; for a photograph that is several times the bytes for nothing the
/// eye sees. Images with transparency, and small ones (line art, icons),
/// stay PNG.
fn compact_images(doc: &mut Document) {
    fn compact(bytes: &mut bytes::Bytes) {
        if bytes.len() < 48 * 1024 || !bytes.starts_with(b"\x89PNG") {
            return;
        }
        let Ok(img) = image::load_from_memory_with_format(bytes, image::ImageFormat::Png) else {
            return;
        };
        if img.width() * img.height() < 128 * 128 {
            return;
        }
        let rgb = if img.color().has_alpha() {
            let rgba = img.to_rgba8();
            if rgba.pixels().any(|p| p[3] != 255) {
                return;
            }
            image::DynamicImage::ImageRgba8(rgba).to_rgb8()
        } else {
            img.to_rgb8()
        };
        let mut out = Vec::new();
        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 92);
        if rgb.write_with_encoder(enc).is_ok() && out.len() < bytes.len() {
            *bytes = out.into();
        }
    }
    for sp in doc.spreads.iter_mut() {
        for r in sp.spread.rectangles.iter_mut() {
            if let Some(b) = r.image_bytes.as_mut() {
                compact(b);
            }
        }
    }
}

/// The hyphenated compounds a line spells in its middle: `"a two-way
/// street"` → `two-way`.
fn mid_line_compounds(line: &str) -> Vec<String> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let n = words.len();
    words
        .iter()
        .enumerate()
        .filter(|(i, w)| *i + 1 < n && w.contains('-') && !w.ends_with('-'))
        .map(|(_, w)| {
            w.trim_matches(|c: char| !c.is_alphanumeric() && c != '-')
                .to_lowercase()
        })
        .filter(|w| w.chars().filter(|c| *c == '-').count() >= 1)
        .collect()
}

/// Resolve the line-end hyphen markers of a paragraph's runs: a hyphen
/// where the joined word is one the document spells hyphenated, nothing
/// (hyphenation) otherwise.
fn resolve_hyphens(p: &mut Para, compounds: &BTreeSet<String>) {
    let full: String = p.runs.iter().map(|r| r.text.as_str()).collect();
    if !full.contains(text::HYPHEN_JOIN) {
        return;
    }
    // Decide per marker on the whole text, then rewrite the runs.
    let chars: Vec<char> = full.chars().collect();
    let mut keep: Vec<bool> = Vec::new();
    for (i, c) in chars.iter().enumerate() {
        if *c != text::HYPHEN_JOIN {
            continue;
        }
        let is_word = |c: &char| c.is_alphanumeric() || *c == '-' || *c == text::HYPHEN_JOIN;
        let mut a = i;
        while a > 0 && is_word(&chars[a - 1]) {
            a -= 1;
        }
        let mut b = i + 1;
        while b < chars.len() && is_word(&chars[b]) {
            b += 1;
        }
        let word: String = chars[a..b]
            .iter()
            .map(|c| if *c == text::HYPHEN_JOIN { '-' } else { *c })
            .collect::<String>()
            .to_lowercase();
        // A word the document hyphenates mid-line, or one already
        // hyphenated elsewhere in itself ("state-of-the-art"), keeps it.
        let other_hyphens = chars[a..b].contains(&'-');
        keep.push(compounds.contains(&word) || other_hyphens);
    }
    let mut k = 0;
    for r in p.runs.iter_mut() {
        if !r.text.contains(text::HYPHEN_JOIN) {
            continue;
        }
        let mut out = String::with_capacity(r.text.len());
        for c in r.text.chars() {
            if c == text::HYPHEN_JOIN {
                if keep.get(k).copied().unwrap_or(false) {
                    out.push('-');
                }
                k += 1;
            } else {
                out.push(c);
            }
        }
        r.text = out;
    }
}

/// Substitute faces' metrics per document font, measured once over every
/// character the document sets in that font.
#[derive(Default)]
struct MetricsCache {
    map: std::cell::RefCell<HashMap<u32, Option<std::rc::Rc<fonts::Metrics>>>>,
}

impl MetricsCache {
    fn get(
        &self,
        font: u32,
        fonts: &FontTable,
        recipe: &Recipe,
        book: &FontBook,
    ) -> Option<std::rc::Rc<fonts::Metrics>> {
        self.map
            .borrow_mut()
            .entry(font)
            .or_insert_with(|| {
                let (fam, sty) = fonts.choice(font, recipe);
                let chars: Vec<char> = fonts.chars[font as usize]
                    .iter()
                    .flat_map(|c| std::iter::once(*c).chain(c.to_uppercase()))
                    .chain([' '])
                    .collect();
                book.metrics(&fam, &sty, chars).map(std::rc::Rc::new)
            })
            .clone()
    }

    /// The tracking that sets this paragraph at its own width in the
    /// substitute face.
    fn para_fit(
        &self,
        p: &Para,
        k: &ParaKey,
        fonts: &FontTable,
        recipe: &Recipe,
        book: &FontBook,
    ) -> Option<f32> {
        if p.adv_n == 0 {
            return None;
        }
        let m = self.get(k.font, fonts, recipe, book)?;
        let chars = if k.caps {
            p.chars.to_uppercase()
        } else {
            p.chars.clone()
        };
        let sub: f32 = chars
            .chars()
            .map(|c| m.advance(c).unwrap_or(0.5))
            .sum::<f32>()
            * fonts.scale(k.font, recipe);
        let base = (p.tracking / 5.0).round() * 5.0;
        Some((base + (p.adv_em - sub) / p.adv_n as f32 * 1000.0).clamp(-150.0, 250.0))
    }
}

/// Mark the runs set in a font the recipe draws as outlines.
fn mark_outlined(
    items: &mut [Item],
    faces: &HashMap<u128, vectors::ir::FontFace>,
    outline: &[String],
) {
    for it in items.iter_mut() {
        match it {
            Item::Group(g) => mark_outlined(&mut g.items, faces, outline),
            Item::Text(t) => {
                let name = t
                    .font_key
                    .and_then(|k| faces.get(&k).map(|f| f.postscript_name.clone()))
                    .or_else(|| t.face.as_ref().map(|f| f.postscript_name.clone()))
                    .or_else(|| t.font_name.clone().map(|n| vectors::strip_subset(&n)));
                if name.is_some_and(|n| outline.contains(&n)) {
                    t.outline = true;
                }
            }
            _ => {}
        }
    }
}

/// Characters a font's text is rarely made of: a run of them is a font
/// whose codes the PDF passes through as text (no ToUnicode, a custom
/// encoding), not words. Brackets, %, currency, points and dashes are
/// figures' company and do not count.
const CODE_SYMBOLS: &str = "\"#$*+;<=>?@[\\]^_`{|}~!&";

/// How a font's glyphs on a page read.
#[derive(Default)]
struct Legibility {
    /// Glyphs with ink.
    inked: u32,
    /// Of those, with no text and no name.
    unread: u32,
    /// With text made of [`CODE_SYMBOLS`].
    symbols: u32,
    /// With a name in the font program that says what they are.
    named: u32,
    /// Of the named ones with text, those whose name says otherwise (a
    /// ToUnicode that maps every code to itself).
    contradicted: u32,
    /// And those whose name agrees.
    confirmed: u32,
    /// Letters, and of them vowels: words have vowels, codes passed through
    /// for letters rarely do.
    letters: u32,
    vowels: u32,
}

impl Legibility {
    /// Its text is not text: mostly unread, a page's worth of symbols, or
    /// contradicted by the program's own names for its glyphs.
    fn illegible(&self) -> bool {
        self.unread * 2 > self.inked
            || (self.inked >= 12 && self.symbols * 8 > self.inked)
            || (self.letters >= 20 && self.vowels * 7 < self.letters)
            || (self.contradicted >= 5 && self.contradicted > 2 * self.confirmed)
    }
    /// Its program names its glyphs well enough to read them all by name.
    fn named(&self) -> bool {
        self.named * 10 >= self.inked * 9
    }
}

/// The page's painted areas, pictures and filled shapes, as boxes in spread
/// coordinates (`[left, top, right, bottom]`): what text can wrap round.
fn painted(items: &[Item], dx: f32, out: &mut Vec<[f32; 4]>) {
    for it in items {
        match it {
            Item::Group(g) => painted(&g.items, dx, out),
            Item::Image(i) => {
                let [a, b, c, d, e, f] = i.transform;
                let pts = [
                    (e, f),
                    (a + e, b + f),
                    (c + e, d + f),
                    (a + c + e, b + d + f),
                ];
                let (x0, x1) = pts
                    .iter()
                    .fold((f32::MAX, f32::MIN), |(l, r), p| (l.min(p.0), r.max(p.0)));
                let (y0, y1) = pts
                    .iter()
                    .fold((f32::MAX, f32::MIN), |(t, bt), p| (t.min(p.1), bt.max(p.1)));
                out.push([x0 + dx, y0, x1 + dx, y1]);
            }
            Item::Path(p) if p.fill.is_some() => {
                let mut bx = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
                for c in &p.contours {
                    for an in &c.anchors {
                        bx = [
                            bx[0].min(an.anchor[0]),
                            bx[1].min(an.anchor[1]),
                            bx[2].max(an.anchor[0]),
                            bx[3].max(an.anchor[1]),
                        ];
                    }
                }
                if bx[0] < bx[2] && bx[1] < bx[3] {
                    out.push([bx[0] + dx, bx[1], bx[2] + dx, bx[3]]);
                }
            }
            _ => {}
        }
    }
}

/// Text past the page's own edges: an exporter that writes each page with
/// its whole spread puts the facing page's text outside the page box,
/// where a viewer never shows it. Set beside that facing page, it would
/// lie over the facing page's own text, a second time.
fn drop_off_page_text(items: &mut Vec<Item>, w: f32, h: f32) {
    items.retain_mut(|it| match it {
        Item::Group(g) => {
            drop_off_page_text(&mut g.items, w, h);
            true
        }
        Item::Text(t) => {
            t.glyphs
                .retain(|g| g.x > -1.0 && g.x < w + 1.0 && g.y > -1.0 && g.y < h + 1.0);
            !t.glyphs.is_empty()
        }
        _ => true,
    });
}

/// Text a page draws twice, exactly over itself (an exporter that paints
/// each text object again): the copy adds nothing to the page, and as a
/// second frame it would leave an edit's old text standing under the new.
fn drop_repeated_text(items: &mut Vec<Item>, seen: &mut HashSet<String>) {
    items.retain_mut(|it| match it {
        Item::Group(g) => {
            drop_repeated_text(&mut g.items, seen);
            true
        }
        Item::Text(t) if !t.glyphs.is_empty() => {
            let at: Vec<(i32, i32)> = t
                .glyphs
                .iter()
                .map(|g| ((g.x * 50.0).round() as i32, (g.y * 50.0).round() as i32))
                .collect();
            let key = format!(
                "{:?}|{}|{:?}|{}|{:?}|{:?}|{:?}",
                t.font_key,
                t.text,
                t.fill,
                t.opacity,
                t.blend,
                (t.font_size_pt * 100.0).round(),
                at
            );
            seen.insert(key)
        }
        _ => true,
    });
}

/// Two spellings of a glyph's text the same letters: case aside (a small
/// capital's name gives its capital), ligatures spelt out.
fn same_letters(a: &str, b: &str) -> bool {
    let norm = |s: &str| -> String {
        s.chars()
            .flat_map(|c| match c {
                '\u{FB00}' => "ff".chars().collect::<Vec<_>>(),
                '\u{FB01}' => "fi".chars().collect(),
                '\u{FB02}' => "fl".chars().collect(),
                '\u{FB03}' => "ffi".chars().collect(),
                '\u{FB04}' => "ffl".chars().collect(),
                '\u{FB05}' | '\u{FB06}' => "st".chars().collect(),
                c => c.to_lowercase().collect(),
            })
            .collect()
    };
    norm(a) == norm(b)
}

/// A font whose text is not text (no ToUnicode and a custom encoding: an
/// advertisement's fonts, set elsewhere and flattened, give control codes
/// and punctuation for letters) is read by its program's glyph names where
/// they name every glyph; otherwise its runs on the page keep their look as
/// outlines. A font with the odd unnamed glyph (an ornament) stays text.
fn mark_unreadable(items: &mut [Item], fonts: &mut FontTable) {
    fn tally(items: &[Item], fonts: &mut FontTable, out: &mut HashMap<u128, Legibility>) {
        for it in items {
            match it {
                Item::Group(g) => tally(&g.items, fonts, out),
                Item::Text(t) if !t.outline => {
                    let Some(key) = t.font_key else { continue };
                    for g in &t.glyphs {
                        if g.ink_top.is_none() {
                            continue;
                        }
                        let name = g.gid.and_then(|gid| fonts.named_text(key, gid));
                        let e = out.entry(key).or_default();
                        e.inked += 1;
                        if g.text.is_empty() && name.is_none() {
                            e.unread += 1;
                        }
                        if g.text.chars().any(|c| CODE_SYMBOLS.contains(c)) {
                            e.symbols += 1;
                        }
                        for c in g.text.chars().filter(|c| latin_letter(*c)) {
                            e.letters += 1;
                            if "aeiouyAEIOUYäöüéèàáíóúâêîôûåæøÄÖÜÉÈÀÁÍÓÚÂÊÎÔÛÅÆØ".contains(c)
                            {
                                e.vowels += 1;
                            }
                        }
                        if let Some(n) = &name {
                            e.named += 1;
                            if !g.text.is_empty() {
                                if same_letters(n, &g.text) {
                                    e.confirmed += 1;
                                } else {
                                    e.contradicted += 1;
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
    fn mend(
        items: &mut [Item],
        fonts: &mut FontTable,
        by_name: &HashSet<u128>,
        outlined: &HashSet<u128>,
    ) {
        for it in items.iter_mut() {
            match it {
                Item::Group(g) => mend(&mut g.items, fonts, by_name, outlined),
                Item::Text(t) => {
                    let Some(key) = t.font_key else { continue };
                    if outlined.contains(&key) {
                        t.outline = true;
                    } else if by_name.contains(&key) {
                        for g in t.glyphs.iter_mut() {
                            if let Some(n) = g.gid.and_then(|gid| fonts.named_text(key, gid)) {
                                if g.ink_top.is_some() {
                                    g.text = n;
                                }
                            }
                        }
                        t.text = t.glyphs.iter().map(|g| g.text.as_str()).collect();
                    }
                }
                _ => {}
            }
        }
    }
    let mut counts = HashMap::new();
    tally(items, fonts, &mut counts);
    if std::env::var_os("PAGED_PDF_DEBUG_FONTS").is_some() {
        for (k, l) in &counts {
            let name = fonts
                .faces
                .get(k)
                .map(|f| f.postscript_name.clone())
                .unwrap_or_default();
            let (plain, moved) = font_texts(items, *k, reads_shifted(items, *k).unwrap_or(29));
            eprintln!(
                "font {name}: inked {} unread {} symbols {} named {} contra {} conf {} letters {} vowels {} | illegible {} shifted {}\n  plain {:?}\n  moved {:?}",
                l.inked, l.unread, l.symbols, l.named, l.contradicted, l.confirmed, l.letters, l.vowels,
                l.illegible(), reads_shifted(items, *k).unwrap_or(0),
                plain.chars().take(160).collect::<String>(),
                moved.chars().take(160).collect::<String>()
            );
        }
    }
    let (mut by_name, mut outlined) = (HashSet::new(), HashSet::new());
    for (k, l) in counts {
        if l.illegible() {
            if l.named() {
                by_name.insert(k);
            } else {
                outlined.insert(k);
            }
        }
    }
    // A font whose codes are its glyph ids in TrueType's standard order
    // (the space at 3, `A` at 36: the character less 29) reads once they
    // are moved back, where that gives words.
    let mut keys = HashSet::new();
    font_keys(items, &mut keys);
    let shifted: HashMap<u128, u32> = keys
        .into_iter()
        .filter_map(|k| reads_shifted(items, k).map(|off| (k, off)))
        .collect();
    if !shifted.is_empty() {
        shift_back(items, fonts, &shifted, &outlined, &by_name);
        outlined.retain(|k| !shifted.contains_key(k));
        by_name.retain(|k| !shifted.contains_key(k));
    }
    if !by_name.is_empty() || !outlined.is_empty() {
        mend(items, fonts, &by_name, &outlined);
    }
    keep_unread_look(items);
}

/// A run whose inked glyphs all came out with no text would set nothing:
/// it keeps its look as outlines.
fn keep_unread_look(items: &mut [Item]) {
    for it in items.iter_mut() {
        match it {
            Item::Group(g) => keep_unread_look(&mut g.items),
            Item::Text(t) if !t.outline => {
                let mut inked = t.glyphs.iter().filter(|g| g.ink_top.is_some()).peekable();
                if inked.peek().is_some() && inked.all(|g| g.text.is_empty()) {
                    t.outline = true;
                }
            }
            _ => {}
        }
    }
}

/// A letter of the Latin alphabet (with its accents): the scripts the vowel
/// tests know. Japanese and Chinese have letters without them.
fn latin_letter(c: char) -> bool {
    c.is_ascii_alphabetic() || (('\u{C0}'..='\u{24F}').contains(&c) && c.is_alphabetic())
}

/// The text a glyph's code gives if the code is its glyph id in TrueType's
/// standard order: the character `off` above it (29 where the order opens
/// with .notdef, .null and a carriage return, the space at 3; a few more or
/// fewer where the subset keeps more or fewer glyphs ahead of the space).
fn standard_order(g: &vectors::ir::GlyphPos, off: u32) -> Option<char> {
    let code = match g.text.chars().collect::<Vec<_>>().as_slice() {
        [c] => *c as u32,
        [] => g.passed_code? as u32,
        _ => return None,
    };
    char::from_u32(code + off).filter(|c| (' '..='~').contains(c))
}

/// How much a text's letters read like English: their mean log frequency
/// (words about -3.0; letters moved off by a few places under -3.4).
/// `None` under three letters.
fn english_score(s: &str) -> Option<f32> {
    const FREQ: [f32; 26] = [
        8.2, 1.5, 2.8, 4.3, 12.7, 2.2, 2.0, 6.1, 7.0, 0.15, 0.8, 4.0, 2.4, 6.7, 7.5, 1.9, 0.1, 6.0,
        6.3, 9.1, 2.8, 1.0, 2.4, 0.15, 2.0, 0.07,
    ];
    let lp: Vec<f32> = s
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| (FREQ[(c.to_ascii_lowercase() as u8 - b'a') as usize] / 100.0).ln())
        .collect();
    (lp.len() >= 3).then(|| lp.iter().sum::<f32>() / lp.len() as f32)
}

/// Whether a font's glyphs, moved back to TrueType's standard order, read
/// as words where as they are they do not: of its words (letters, a vowel
/// among them), four in five or more moved back, and a fifth fewer at least
/// as they stand.
/// A run's text as it stands and moved back to TrueType's standard order,
/// a word space where the glyphs leave a gap.
fn run_texts(t: &vectors::ir::TextItem, off: u32) -> (String, String) {
    let (mut plain, mut moved) = (String::new(), String::new());
    let mut end: Option<f32> = None;
    for g in &t.glyphs {
        // A word space set as a gap, not a glyph.
        if end.is_some_and(|e| g.x - e > 0.2 * g.size) {
            plain.push(' ');
            moved.push(' ');
        }
        end = Some(g.x + g.advance.unwrap_or(0.5 * g.size));
        plain.push_str(if g.text.is_empty() { " " } else { &g.text });
        moved.push(standard_order(g, off).unwrap_or('?'));
    }
    (plain, moved)
}

/// A font's text on a page as it stands and moved back, run after run.
fn font_texts(items: &[Item], key: u128, off: u32) -> (String, String) {
    fn walk(items: &[Item], key: u128, off: u32, plain: &mut String, moved: &mut String) {
        for it in items {
            match it {
                Item::Group(g) => walk(&g.items, key, off, plain, moved),
                Item::Text(t) if t.font_key == Some(key) => {
                    let (p, m) = run_texts(t, off);
                    plain.push_str(&p);
                    plain.push(' ');
                    moved.push_str(&m);
                    moved.push(' ');
                }
                _ => {}
            }
        }
    }
    let (mut plain, mut moved) = (String::new(), String::new());
    walk(items, key, off, &mut plain, &mut moved);
    (plain, moved)
}

/// Of a text's words (two characters or more, a letter among them), those
/// that read as one: letters (and a word's punctuation), a vowel among
/// them, set in lower case, capitals or with a capital first ("eEF" is no
/// word). Figures (a phone number, 50%) count neither way.
fn word_shares(s: &str) -> (usize, usize) {
    let all: Vec<&str> = s
        .split_whitespace()
        .filter(|w| w.chars().count() >= 2 && w.chars().any(|c| c.is_alphabetic()))
        .collect();
    let good = all
        .iter()
        .filter(|w| {
            let letters: Vec<char> = w.chars().filter(|c| c.is_alphabetic()).collect();
            let cased = letters.iter().skip(1).all(|c| c.is_lowercase())
                || letters.iter().all(|c| c.is_uppercase());
            cased
                && w.chars()
                    .all(|c| c.is_alphabetic() || ".,:;'’-()".contains(c))
                && w.chars().any(|c| "aeiouyAEIOUY".contains(c))
        })
        .count();
    (good, all.len())
}

/// The offset (20 to 40) by which a font's codes read moved back, the one
/// whose letters read most like English, if any does.
fn reads_shifted(items: &[Item], key: u128) -> Option<u32> {
    (20..=40)
        .filter(|off| reads_shifted_by(items, key, *off))
        .max_by(|a, b| {
            let score = |off: u32| english_score(&font_texts(items, key, off).1).unwrap_or(-9.0);
            score(*a).partial_cmp(&score(*b)).unwrap()
        })
}

fn reads_shifted_by(items: &[Item], key: u128, off: u32) -> bool {
    let (plain, moved) = font_texts(items, key, off);
    let (pg, pn) = word_shares(&plain);
    let (mg, mn) = word_shares(&moved);
    let share = |g: usize, n: usize| if n == 0 { 0.0 } else { g as f32 / n as f32 };
    let (p, m) = (share(pg, pn), share(mg, mn));
    // As it stands, six letters at least (a font of figures moves back into
    // letters too, and stays figures), at random: under three in ten vowels
    // (words run near two in five, and a heading in a font of its own still
    // reads).
    let letters: Vec<char> = plain.chars().filter(|c| latin_letter(*c)).collect();
    let vowels = |cs: &[char]| cs.iter().filter(|c| "aeiouyAEIOUY".contains(**c)).count();
    let random = letters.len() >= 6 && vowels(&letters) * 10 < letters.len() * 3;
    // And its letters read like English moved back, more than as they stand.
    let english = match (english_score(&plain), english_score(&moved)) {
        (Some(p), Some(m)) => m > p && m >= -3.4,
        (None, Some(m)) => m >= -3.4,
        _ => false,
    };
    random && english && mn >= 2 && m >= 0.8 && m - p >= 0.2
}

fn font_keys(items: &[Item], out: &mut HashSet<u128>) {
    for it in items {
        match it {
            Item::Group(g) => font_keys(&g.items, out),
            Item::Text(t) => {
                if let Some(k) = t.font_key {
                    out.insert(k);
                }
            }
            _ => {}
        }
    }
}

/// How a run of a font that moves back reads best.
#[derive(Clone, Copy, PartialEq)]
enum RunReading {
    /// Moved back: its words read.
    Moved,
    /// Nothing left to show as it stands (codes cleared as controls) and
    /// figures moved back (a phone number): moved unless its glyphs are
    /// also those of a run that reads neither way.
    Figures,
    /// As it stands (a heading in plain codes in the same font).
    Kept,
    /// Neither way (codes of another order, as where a merged font carries
    /// several subsets): its look as outlines.
    Unread,
}

fn run_reading(t: &vectors::ir::TextItem, off: u32) -> RunReading {
    let (plain, moved) = run_texts(t, off);
    let (pg, pn) = word_shares(&plain);
    let (mg, mn) = word_shares(&moved);
    let (sp, sm) = (english_score(&plain), english_score(&moved));
    let gain = match (sp, sm) {
        (Some(p), Some(m)) => m - p,
        (None, Some(_)) => 1.0,
        _ => 0.0,
    };
    // Letters that read worse moved back stay as they are.
    let readable = gain >= 0.0;
    let figures = {
        let ink: Vec<char> = moved.chars().filter(|c| !c.is_whitespace()).collect();
        !ink.is_empty() && ink.iter().filter(|c| c.is_ascii_digit()).count() * 5 >= ink.len() * 3
    };
    // A tie on words in a font that moves back follows the font, unless its
    // letters read much worse so (three letters say little: "off" scores
    // under "RII").
    let tie = mg * pn == pg * mn && gain > -0.8;
    let blank = plain.trim().is_empty();
    // Better moved back: more of its words read, or its letters read more
    // like words, or it had none and gains some.
    let better = (readable || tie)
        && if pn > 0 {
            mn > 0 && (mg * pn > pg * mn || gain >= 0.3 || tie)
        } else {
            mn > 0 && mg * 5 >= mn * 4
        };
    if better {
        return RunReading::Moved;
    }
    if blank && figures {
        return RunReading::Figures;
    }
    // Half its glyphs without text, or no letter either way: it reads
    // neither as it stands nor moved back.
    let inked: Vec<_> = t.glyphs.iter().filter(|g| g.ink_top.is_some()).collect();
    let unread = inked.iter().filter(|g| g.text.is_empty()).count();
    let lettered = |s: &str| s.chars().any(char::is_alphabetic);
    if !inked.is_empty() && (unread * 2 >= inked.len() || (!lettered(&plain) && !lettered(&moved)))
    {
        return RunReading::Unread;
    }
    RunReading::Kept
}

/// Moves back the runs of the fonts in `keys` that read better moved back
/// (a font can carry a heading in plain codes beside an advertisement's
/// standard-order ones); runs that read neither way keep their look as
/// outlines, and the others their font's own treatment: outlines, or the
/// program's glyph names.
fn shift_back(
    items: &mut [Item],
    fonts: &mut FontTable,
    keys: &HashMap<u128, u32>,
    outlined: &HashSet<u128>,
    by_name: &HashSet<u128>,
) {
    /// The glyphs of the runs that read neither way.
    fn unread_glyphs(items: &[Item], keys: &HashMap<u128, u32>, out: &mut HashSet<(u128, u32)>) {
        for it in items {
            match it {
                Item::Group(g) => unread_glyphs(&g.items, keys, out),
                Item::Text(t) => {
                    let Some((key, off)) = t.font_key.and_then(|k| keys.get(&k).map(|o| (k, *o)))
                    else {
                        continue;
                    };
                    if run_reading(t, off) == RunReading::Unread {
                        out.extend(t.glyphs.iter().filter_map(|g| g.gid.map(|gid| (key, gid))));
                    }
                }
                _ => {}
            }
        }
    }
    fn apply(
        items: &mut [Item],
        fonts: &mut FontTable,
        keys: &HashMap<u128, u32>,
        outlined: &HashSet<u128>,
        by_name: &HashSet<u128>,
        unread: &HashSet<(u128, u32)>,
    ) {
        for it in items.iter_mut() {
            match it {
                Item::Group(g) => apply(&mut g.items, fonts, keys, outlined, by_name, unread),
                Item::Text(t) => {
                    let Some((key, off)) = t.font_key.and_then(|k| keys.get(&k).map(|o| (k, *o)))
                    else {
                        continue;
                    };
                    let reading = match run_reading(t, off) {
                        RunReading::Figures
                            if t.glyphs
                                .iter()
                                .any(|g| g.gid.is_some_and(|gid| unread.contains(&(key, gid)))) =>
                        {
                            RunReading::Unread
                        }
                        RunReading::Figures => RunReading::Moved,
                        r => r,
                    };
                    match reading {
                        RunReading::Moved => {
                            for g in t.glyphs.iter_mut() {
                                if let Some(c) = standard_order(g, off) {
                                    g.text = c.to_string();
                                }
                            }
                            t.text = t.glyphs.iter().map(|g| g.text.as_str()).collect();
                        }
                        RunReading::Unread => t.outline = true,
                        _ if outlined.contains(&key) => t.outline = true,
                        _ if by_name.contains(&key) => {
                            for g in t.glyphs.iter_mut() {
                                if let Some(n) = g.gid.and_then(|gid| fonts.named_text(key, gid)) {
                                    if g.ink_top.is_some() {
                                        g.text = n;
                                    }
                                }
                            }
                            t.text = t.glyphs.iter().map(|g| g.text.as_str()).collect();
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }
    let mut unread = HashSet::new();
    unread_glyphs(items, keys, &mut unread);
    apply(items, fonts, keys, outlined, by_name, &unread);
}

/// Debug: the page's item tree, one line per item.
fn dump_items(items: &[Item], depth: usize) {
    for it in items {
        let pad = "  ".repeat(depth);
        match it {
            Item::Group(g) => {
                eprintln!(
                    "{pad}group clip={} opacity={} blend={:?} mask={} items={}",
                    g.clip.is_some(),
                    g.opacity,
                    g.blend,
                    g.mask.as_ref().map_or("none".to_string(), |m| format!(
                        "{} ({} items)",
                        m.mask_type,
                        m.items.len()
                    )),
                    g.items.len()
                );
                if let Some(m) = &g.mask {
                    eprintln!("{pad}  [mask]");
                    dump_items(&m.items, depth + 2);
                }
                dump_items(&g.items, depth + 1);
            }
            Item::Path(p) => eprintln!(
                "{pad}path fill={:?} opacity={} blend={:?}",
                p.fill.as_ref().map(|f| match f {
                    Paint::Solid { rgb, opacity } => format!("solid {rgb:?} a{opacity}"),
                    Paint::Linear { .. } => "linear".into(),
                    Paint::Radial { .. } => "radial".into(),
                    Paint::Mesh { .. } => "mesh".into(),
                }),
                p.opacity,
                p.blend
            ),
            Item::Image(i) => eprintln!(
                "{pad}image {}x{} opacity={} {:?}",
                i.width_px, i.height_px, i.opacity, i.transform
            ),
            Item::Text(t) => eprintln!(
                "{pad}text {:?}",
                t.text.chars().take(30).collect::<String>()
            ),
        }
    }
}

/// A solid rectangle seen through an image's luminosity (a soft glow or
/// fade behind a caption, as InDesign exports a feathered frame) as one
/// image: the rectangle's colour, the mask's luminance as its alpha,
/// clipped to the rectangle. Exact, and it renders wherever an image does.
fn bake_image_masks(items: &mut [Item]) {
    use crate::vectors::ir::{ClipIr, GroupItem, ImageItem};
    use base64::Engine as _;
    for it in items.iter_mut() {
        let Item::Group(g) = it else { continue };
        bake_image_masks(&mut g.items);
        let Some(mask) = &g.mask else { continue };
        if mask.mask_type != "luminosity" || mask.backdrop_rgb.is_some() || g.clip.is_some() {
            continue;
        }
        let ([Item::Image(mi)], [Item::Path(p)]) = (mask.items.as_slice(), g.items.as_slice())
        else {
            continue;
        };
        let Some(Paint::Solid { rgb, opacity: fo }) = &p.fill else {
            continue;
        };
        if p.stroke.is_some() || crate::lower::axis_rect(&p.contours).is_none() {
            continue;
        }
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(mi.data_b64.as_bytes())
        else {
            continue;
        };
        let Ok(img) = image::load_from_memory(&bytes) else {
            continue;
        };
        let lum = img.to_luma8();
        let alpha_scale = fo * p.opacity * g.opacity;
        let [r, gg, b] = rgb.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8);
        let mut rgba = image::RgbaImage::new(lum.width(), lum.height());
        for (x, y, px) in lum.enumerate_pixels() {
            let a = (px[0] as f32 * alpha_scale).round().clamp(0.0, 255.0) as u8;
            rgba.put_pixel(x, y, image::Rgba([r, gg, b, a]));
        }
        let mut png = Vec::new();
        if image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .is_err()
        {
            continue;
        }
        let baked = Item::Image(ImageItem {
            transform: mi.transform,
            width_px: lum.width(),
            height_px: lum.height(),
            data_b64: base64::engine::general_purpose::STANDARD.encode(&png),
            mime: "image/png",
            opacity: 1.0,
            blend: p.blend.or(g.blend),
        });
        *it = Item::Group(GroupItem {
            items: vec![baked],
            clip: Some(ClipIr {
                contours: p.contours.clone(),
                fill_rule: "nonzero",
            }),
            opacity: 1.0,
            blend: None,
            isolated: false,
            knockout: false,
            mask: None,
        });
    }
}

/// A chain's paragraphs as the story holds them (a paragraph a frame break
/// cut is one), each with the lines the PDF sets it in and its style's
/// inferred name.
fn para_lines(blocks: &[&Block], styles: &Styles) -> Vec<(u32, String, String)> {
    let mut out: Vec<(u32, String, String)> = Vec::new();
    let mut join_next = false;
    for b in blocks {
        for (pi, p) in b.paras.iter().enumerate() {
            let name = styles
                .paragraph
                .get(&ParaKey::of(p))
                .map(|s| s.name.clone())
                .unwrap_or_default();
            if join_next && pi == 0 {
                if let Some(last) = out.last_mut() {
                    last.0 += p.n_lines as u32;
                    continue;
                }
            }
            let opening: String = p
                .runs
                .iter()
                .map(|r| r.text.as_str())
                .collect::<String>()
                .chars()
                .take(48)
                .collect();
            out.push((p.n_lines as u32, name, opening));
        }
        join_next = b.paras.last().is_some_and(|p| p.open_end);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vectors::ir::{GlyphPos, TextItem};

    fn run(text: &str, key: u128) -> Item {
        let glyphs = text
            .chars()
            .enumerate()
            .map(|(i, c)| GlyphPos {
                text: c.to_string(),
                x: i as f32 * 5.0,
                y: 100.0,
                advance: Some(5.0),
                size: 10.0,
                hscale: 1.0,
                ink_top: (c != ' ').then_some(0.7),
                ink_bottom: (c != ' ').then_some(0.0),
                gid: None,
                passed_code: None,
            })
            .collect();
        Item::Text(TextItem {
            bbox: [0.0, 90.0, 5.0 * text.chars().count() as f32, 12.0],
            text: text.to_string(),
            font_name: None,
            font_size_pt: 10.0,
            fill: None,
            outlines: Vec::new(),
            rotated: false,
            opacity: 1.0,
            blend: None,
            glyphs,
            face: None,
            font_key: Some(key),
            outline: false,
            turn: None,
        })
    }

    fn outlined(items: &[Item]) -> Vec<bool> {
        items
            .iter()
            .map(|i| match i {
                Item::Text(t) => t.outline,
                _ => false,
            })
            .collect()
    }

    #[test]
    fn a_font_whose_codes_pass_through_as_punctuation_keeps_its_look() {
        // An advertisement's font with no ToUnicode: its letters arrive as
        // the codes' ASCII, punctuation for most of them.
        let mut items = vec![
            run("8\" -+= 1+ ?+;1 2\"+= 1 $)28", 1),
            run("Fast and easy to install, fits all showers", 2),
            run("(12.3) 40,744 92.05% £29.95 – 1/2", 3),
        ];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        assert_eq!(outlined(&items), vec![true, false, false]);
    }

    #[test]
    fn spellings_of_one_glyph_agree_across_case_and_ligatures() {
        assert!(same_letters("A", "a"));
        assert!(same_letters("fi", "\u{FB01}"));
        assert!(!same_letters("H", "8"));
    }

    #[test]
    fn text_drawn_twice_over_itself_is_read_once() {
        let mut items = vec![run("Revenue", 1), run("Revenue", 1), run("Revenue", 2)];
        drop_repeated_text(&mut items, &mut HashSet::new());
        // The copy goes; the same words in another font are their own.
        assert_eq!(items.len(), 2);
    }

    #[test]
    fn the_facing_page_text_a_page_carries_is_not_its_own() {
        // A page 100 wide; its spread's left page's text at x < 0.
        let mut items = vec![run("Revenue", 1), run("Revenue", 1)];
        if let Item::Text(t) = &mut items[1] {
            for g in t.glyphs.iter_mut() {
                g.x -= 612.0;
            }
        }
        drop_off_page_text(&mut items, 100.0, 200.0);
        assert_eq!(items.len(), 1);
    }

    #[test]
    fn a_font_of_consonants_keeps_its_look() {
        let mut items = vec![
            run("BCDFG HJKLM NPQRST VWXZ BCDFGH KLMN", 1),
            run("Made-to-measure blinds, curtains and shutters", 2),
        ];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        assert_eq!(outlined(&items), vec![true, false]);
    }

    #[test]
    fn codes_that_are_glyph_ids_in_the_standard_order_read_moved_back() {
        // "upto off WINDOWS" with every code 29 below its character.
        let shifted: String = "upto off WINDOWS colour range"
            .chars()
            .map(|c| char::from_u32(c as u32 - 29).unwrap())
            .collect();
        let mut items = vec![run(&shifted, 1)];
        // The space's code (3) is a control: no text, the code kept beside.
        if let Item::Text(t) = &mut items[0] {
            for g in t.glyphs.iter_mut() {
                if g.text == "\u{3}" {
                    g.text.clear();
                    g.passed_code = Some('\u{3}');
                }
            }
        }
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let Item::Text(t) = &items[0] else { panic!() };
        assert!(!t.outline);
        assert_eq!(t.text, "upto off WINDOWS colour range");
    }

    #[test]
    fn a_line_with_figures_and_punctuation_below_32_moves_back_whole() {
        // "upto 50% off 0800 587 WINDOWS.CO.UK": the figures, the spaces, the
        // stops and % have codes under 32 (controls, cleared from the text).
        let real = "upto 50% off 0800 587 WINDOWS.CO.UK";
        let codes: String = real
            .chars()
            .map(|c| char::from_u32(c as u32 - 29).unwrap())
            .collect();
        let mut items = vec![run(&codes, 1)];
        if let Item::Text(t) = &mut items[0] {
            for g in t.glyphs.iter_mut() {
                let c = g.text.chars().next().unwrap();
                if c.is_control() {
                    g.text.clear();
                    g.passed_code = Some(c);
                }
            }
        }
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let Item::Text(t) = &items[0] else { panic!() };
        assert_eq!(t.text, real);
    }

    #[test]
    fn a_plain_heading_in_a_moved_font_stays_as_it_reads() {
        let codes = |s: &str| -> String {
            s.chars()
                .map(|c| char::from_u32(c as u32 - 29).unwrap())
                .collect()
        };
        let mut items = vec![
            run("Marketplace", 1),
            run(&codes("Beautiful bespoke window coverings"), 1),
            run(&codes("have been made to measure for years"), 1),
        ];
        for it in items.iter_mut() {
            if let Item::Text(t) = it {
                for g in t.glyphs.iter_mut() {
                    let c = g.text.chars().next().unwrap();
                    if c.is_control() {
                        g.text.clear();
                        g.passed_code = Some(c);
                    }
                }
            }
        }
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let texts: Vec<String> = items
            .iter()
            .map(|i| match i {
                Item::Text(t) => t.text.clone(),
                _ => String::new(),
            })
            .collect();
        assert_eq!(
            texts,
            [
                "Marketplace",
                "Beautiful bespoke window coverings",
                "have been made to measure for years"
            ]
        );
    }

    #[test]
    fn a_short_word_in_a_moved_font_follows_the_font() {
        let codes = |s: &str| -> String {
            s.chars()
                .map(|c| char::from_u32(c as u32 - 29).unwrap())
                .collect()
        };
        let mut items = vec![
            run(&codes("off"), 1),
            run(&codes("Beautiful bespoke window coverings"), 1),
            run(&codes("have been made to measure for years"), 1),
        ];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let Item::Text(t) = &items[0] else { panic!() };
        assert_eq!(t.text, "off");
    }

    #[test]
    fn runs_of_another_order_in_a_moved_font_keep_their_look() {
        let codes = |s: &str| -> String {
            s.chars()
                .map(|c| char::from_u32(c as u32 - 29).unwrap())
                .collect()
        };
        // Codes 1, 2, 3, ... in first use (another subset merged into the
        // font): no text, and the same glyph 11 as the figures-only run.
        let other = |cs: &[(u32, u32)]| {
            let mut it = run(&"x".repeat(cs.len()), 1);
            if let Item::Text(t) = &mut it {
                for (g, (code, gid)) in t.glyphs.iter_mut().zip(cs) {
                    g.text.clear();
                    g.passed_code = char::from_u32(*code);
                    g.gid = Some(*gid);
                }
                t.text.clear();
            }
            it
        };
        let mut items = vec![
            run(&codes("Beautiful bespoke window coverings"), 1),
            run(&codes("have been made to measure for years"), 1),
            other(&[(8, 14), (21, 11), (30, 15)]),
            other(&[(21, 11), (21, 11)]),
        ];
        for it in items.iter_mut().take(2) {
            if let Item::Text(t) = it {
                for g in t.glyphs.iter_mut() {
                    let c = g.text.chars().next().unwrap();
                    if c.is_control() {
                        g.text.clear();
                        g.passed_code = Some(c);
                    }
                }
            }
        }
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let looks: Vec<(String, bool)> = items
            .iter()
            .map(|i| match i {
                Item::Text(t) => (t.text.clone(), t.outline),
                _ => (String::new(), false),
            })
            .collect();
        assert_eq!(
            looks[0],
            ("Beautiful bespoke window coverings".into(), false)
        );
        assert!(looks[2].1 && looks[3].1, "{looks:?}");
        assert_eq!(looks[3].0, "");
    }

    #[test]
    fn a_style_keeps_the_gap_most_of_its_text_sits_at() {
        // Many short paragraphs set apart, a few long ones set close.
        let mut v = vec![(11.0, 40.0); 6];
        v.extend([(0.0, 900.0), (0.2, 800.0)]);
        assert_eq!(weighted_mode(&v), 0.0);
        // Gaps within 0.75 pt are one: their weighted mean, in quarters.
        assert_eq!(weighted_mode(&[(11.0, 40.0), (11.1, 40.0)]), 11.0);
    }

    #[test]
    fn recurring_spacing_becomes_a_variant_style_and_one_offs_stay_local() {
        let para = |text: &str, sb: Option<f32>| Paragraph {
            paragraph_style: Some("ParagraphStyle/Body".into()),
            space_before: sb,
            runs: vec![CharacterRun {
                text: text.into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let body = "x".repeat(1000);
        let mut paragraphs = vec![para(&body, None); 3];
        paragraphs.extend(vec![para(&"y".repeat(400), Some(12.0)); 3]);
        paragraphs.push(para("z", Some(3.0)));
        let mut stories = vec![ParsedStory {
            src: "Stories/Story_s.xml".into(),
            self_id: "s".into(),
            story: Story {
                paragraphs,
                ..Default::default()
            },
        }];
        let mut sheet = paged_model::StyleSheet::default();
        sheet.paragraph_styles.insert(
            "ParagraphStyle/Body".into(),
            ParagraphStyleDef {
                self_id: "ParagraphStyle/Body".into(),
                name: Some("Body".into()),
                ..Default::default()
            },
        );
        spacing_variants(&mut stories, &mut sheet);
        let ps = &stories[0].story.paragraphs;
        assert_eq!(
            ps[3].paragraph_style.as_deref(),
            Some("ParagraphStyle/Body Space Before 12")
        );
        assert_eq!(ps[3].space_before, None);
        let v = &sheet.paragraph_styles["ParagraphStyle/Body Space Before 12"];
        assert_eq!(v.based_on.as_deref(), Some("ParagraphStyle/Body"));
        assert_eq!(v.space_before, Some(12.0));
        // One character in 4,201 stays local: under 1 %.
        assert_eq!(ps[6].space_before, Some(3.0));
        assert_eq!(
            ps[6].paragraph_style.as_deref(),
            Some("ParagraphStyle/Body")
        );
    }

    #[test]
    fn a_character_the_font_lacks_reads_in_a_spelling_it_has() {
        assert_eq!(equivalents('\u{2011}'), &["\u{2010}", "-"]);
        assert_eq!(equivalents('\u{215B}')[0], "1\u{2044}8");
        assert!(equivalents('a').is_empty());
    }

    #[test]
    fn a_folio_and_a_web_address_stay_as_they_read() {
        let mut items = vec![
            run("EXAMPLE11.COM", 1),
            run("134", 1),
            run("EXAMPLE11.COM", 1),
        ];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let texts: Vec<String> = items
            .iter()
            .map(|i| match i {
                Item::Text(t) => t.text.clone(),
                _ => String::new(),
            })
            .collect();
        assert_eq!(texts, ["EXAMPLE11.COM", "134", "EXAMPLE11.COM"]);
    }

    #[test]
    fn a_font_of_figures_is_never_moved_back() {
        let mut items = vec![run("40,744 39,128 (12.3) 92.05 1,559.4", 1)];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        let Item::Text(t) = &items[0] else { panic!() };
        assert_eq!(t.text, "40,744 39,128 (12.3) 92.05 1,559.4");
    }

    #[test]
    fn japanese_text_is_text() {
        let mut items = vec![run(
            "日本語の文章はここにあります。共同編集者と翻訳と印刷のページ",
            1,
        )];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        assert_eq!(outlined(&items), vec![false]);
    }

    #[test]
    fn a_short_run_of_symbols_stays_text() {
        // Too few glyphs to judge (a heading's ampersand).
        let mut items = vec![run("& HEARTY", 1)];
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        assert_eq!(outlined(&items), vec![false]);
    }

    #[test]
    fn a_font_of_glyphs_without_text_or_names_keeps_its_look() {
        let mut items = vec![run("abcdefgh", 1), run("abcdefgh", 2)];
        if let Item::Text(t) = &mut items[0] {
            for g in t.glyphs.iter_mut().take(6) {
                g.text.clear();
            }
        }
        if let Item::Text(t) = &mut items[1] {
            // An ornament now and then stays in its text.
            t.glyphs[3].text.clear();
        }
        let mut fonts = FontTable::default();
        mark_unreadable(&mut items, &mut fonts);
        assert_eq!(outlined(&items), vec![true, false]);
    }
}
