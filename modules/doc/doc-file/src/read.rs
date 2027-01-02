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

//! What the document says now, as the save-back compares it with the Word
//! package it came from (`docx_export`'s inputs): the body, the cells, the
//! styles, the colours, the headers and footers, the notes, the bookmarks,
//! the text boxes, the pictures and the shapes. Text is read as a host
//! reads it (`paged_wire::content`).

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet};

use docx_export::crop::{CellPicturesIn, PictureIn, PicturesIn};
use docx_export::lineup::PlacesIn;
use docx_export::para_format::Formats;
use docx_export::shapes::ShapeFrameIn;
use docx_export::structure::{AnchorIn, HeaderContentIn, NoteTextIn, StructureIn};
use docx_export::textbox::TextBoxIn;
use docx_export::{
    CellContentIn, NativeDocIn, PageIn, ParagraphContentIn, StoryContentIn, StyleIn,
    TableContentIn, TableParagraphs,
};
use docx_lower::ir::{LoweredBlock, LoweredDoc, LoweredItemKind};
use docx_skeleton::Built;
use paged_model::{AnchoredFrame, Paragraph, Story, Table};
use paged_mutate::style_fields;
use paged_scene::Document;
use paged_wire::content;
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::formats;
use crate::parts::WordDocument;
use crate::tables::{self, Live};
use crate::DocSession;

/// The sRGB (`RRGGBB`) each swatch shows as, by swatch id.
pub type Colors = BTreeMap<String, String>;

/// A document that came from Word, read back.
pub struct Read {
    pub content: StoryContentIn,
    pub cells: Vec<CellContentIn>,
    /// The tables with other rows than Word's, whole.
    pub tables: Vec<TableContentIn>,
    pub colors: Colors,
    pub styles: Vec<StyleIn>,
    pub layout: TableParagraphs,
    pub structure: StructureIn,
    /// What cannot be found in the document any more.
    pub skips: Vec<String>,
}

/// The wire form of `value` in the save-back's own type: what a host would
/// have handed over.
fn wire<T: DeserializeOwned>(value: &impl Serialize) -> Result<T, String> {
    let value = serde_json::to_value(value).map_err(|e| e.to_string())?;
    serde_json::from_value(value).map_err(|e| e.to_string())
}

fn story<'a>(doc: &'a Document, id: &str) -> Option<&'a Story> {
    let found = doc.stories.iter().find(|s| s.self_id == id)?;
    Some(&found.story)
}

fn story_in<'a>(doc: &'a Document, id: &str) -> Result<&'a Story, String> {
    story(doc, id).ok_or_else(|| format!("the text {id} is no longer in the document"))
}

fn story_content(id: &str, paragraphs: &[Paragraph]) -> Result<StoryContentIn, String> {
    Ok(StoryContentIn {
        self_id: id.to_string(),
        paragraphs: paragraph_contents(paragraphs)?,
        comments: Vec::new(),
    })
}

fn paragraph_contents(paragraphs: &[Paragraph]) -> Result<Vec<ParagraphContentIn>, String> {
    paragraphs
        .iter()
        .map(|p| wire(&content::paragraph_content(p)))
        .collect()
}

/// The pictures anchored in each of the paragraphs.
fn pictures(paragraphs: &[Paragraph]) -> Result<Vec<Vec<PictureIn>>, String> {
    paragraphs
        .iter()
        .map(|p| wire(&content::paragraph_content(p).pictures))
        .collect()
}

/// How many paragraphs a list of blocks became: one per Word paragraph, one
/// more per break that splits it, and one per table when tables have a
/// paragraph of their own. The paragraphs of a table that became text count
/// as paragraphs.
pub(crate) fn paragraph_count(blocks: &[LoweredBlock], layout: TableParagraphs) -> usize {
    blocks
        .iter()
        .map(|b| match b {
            LoweredBlock::Paragraph(p) => 1 + p.segments.len(),
            LoweredBlock::Table(t) if !t.flow.is_empty() => {
                t.flow.iter().map(|p| 1 + p.segments.len()).sum()
            }
            LoweredBlock::Table(_) => usize::from(layout == TableParagraphs::Own),
        })
        .sum()
}

/// Read `from`, a Word document in `doc` that came from `word`. `shown` is
/// what every swatch looks like.
pub fn read(
    doc: &Document,
    from: &WordDocument,
    word: &DocSession,
    shown: &Colors,
) -> Result<Read, String> {
    let ir = &word.lowered();
    let ids = &from.stories;
    let layout = if from.label.table_paragraphs == Some(true) {
        TableParagraphs::Own
    } else {
        TableParagraphs::Joined
    };
    let starts = ir.story_starts();
    let mut body = StoryContentIn {
        self_id: ids.first().cloned().unwrap_or_default(),
        paragraphs: Vec::new(),
        comments: Vec::new(),
    };
    let mut anchors = Vec::new();
    let mut body_pictures = Vec::new();
    let mut formats = Formats::default();
    let mut skips = Vec::new();
    let as_opened = OnceCell::new();
    let mut live: Vec<Live> = Vec::new();
    let mut held: Vec<&Table> = Vec::new();
    let mut places = PlacesIn::default();
    // The paragraph of each live table.
    let mut table_at: Vec<usize> = Vec::new();
    for (k, id) in ids.iter().enumerate() {
        let story = match story(doc, id) {
            Some(story) => story,
            None if layout == TableParagraphs::Own => {
                skips.push(format!(
                    "the text of section {} is no longer in the document; it keeps its Word text",
                    k + 1
                ));
                let opened: &Built = as_opened.get_or_init(|| word.build("section"));
                let id = opened.stories.get(k).map_or("", String::as_str);
                story_in(&opened.document, id)?
            }
            None => story_in(doc, id)?,
        };
        // A document of the older layout can end a story in an empty
        // paragraph its frame came with, which is not Word's.
        let blocks = &ir.story.blocks;
        let first = starts.get(k).copied().unwrap_or(blocks.len());
        let end = starts.get(k + 1).copied().unwrap_or(blocks.len());
        let blocks = &blocks[first..end];
        let opened = paragraph_count(blocks, layout);
        let words = blocks.iter().rev().take_while(|b| match b {
            LoweredBlock::Paragraph(p) => p.runs.iter().all(|r| r.text.is_empty()),
            LoweredBlock::Table(_) => false,
        });
        let words = words.count();
        let empty = |p: &&Paragraph| p.table.is_none() && is_empty(p);
        let empties = story.paragraphs.iter().rev().take_while(empty).count();
        let extra = match layout {
            TableParagraphs::Own => 0,
            TableParagraphs::Joined => story.paragraphs.len().saturating_sub(opened),
        };
        let kept = story.paragraphs.len() - extra.min(empties.saturating_sub(words));
        let paragraphs = &story.paragraphs[..kept];
        let base = body.paragraphs.len();
        places.stories.push(base);
        for (at, p) in paragraphs.iter().enumerate() {
            let held = p.anchored_frames.len() + p.equations.len();
            if held > 0 {
                places.objects.insert(base + at);
            }
            if layout == TableParagraphs::Own && p.table.is_some() {
                places.tables.insert(base + at, None);
                table_at.push(base + at);
            }
        }
        anchors.extend(content::text_anchors(story).into_iter().map(|a| AnchorIn {
            name: a.name,
            paragraph: base + a.paragraph as usize,
            offset: a.offset as usize,
        }));
        body.paragraphs.extend(paragraph_contents(paragraphs)?);
        body_pictures.extend(pictures(paragraphs)?);
        let of = |p| formats::of(doc, p, shown);
        formats.now.extend(paragraphs.iter().map(of));
        for c in content::comments(story) {
            if body.comments.iter().any(|x| x.id == c.comment.id) {
                continue;
            }
            body.comments.push(docx_export::CommentContentIn {
                id: c.comment.id.clone(),
                parent_id: c.comment.parent.clone(),
                start: c.range.map(|r| r.0),
                end: c.range.map(|r| r.1),
                text: c.comment.text.clone(),
                author: c.comment.author.clone(),
                initials: c.comment.initials.clone(),
                date: c.comment.date.clone(),
                resolved: c.comment.resolved,
                ..Default::default()
            });
        }
        let tables = story.paragraphs.iter().filter_map(|p| p.table.as_ref());
        for (n, table) in tables.enumerate() {
            live.push(Live::new(k, n, table));
            held.push(table);
        }
    }

    let found = tables::find(ir, &live);
    for (block, table) in &found {
        if let Some(at) = table_at.get(*table) {
            places.tables.insert(*at, Some(*block));
        }
    }
    let mut cells = Vec::new();
    let mut cell_pictures = Vec::new();
    let mut whole = Vec::new();
    for (block, b) in ir.story.blocks.iter().enumerate() {
        let LoweredBlock::Table(table) = b else {
            continue;
        };
        if !tables::is_native(b) {
            continue;
        }
        let Some((now, native)) = found.get(&block).map(|j| (&live[*j], held[*j])) else {
            skips.push(format!(
                "block {block}: the table is no longer in the document (deleted, or columns \
                 added or removed); it keeps its Word text"
            ));
            continue;
        };
        if now.rows != table.rows {
            whole.push(TableContentIn {
                block,
                rows: (0..now.rows)
                    .map(|r| {
                        let cell = |c| now.cells.get(&(r, c)).cloned().unwrap_or_default();
                        (0..now.cols).map(cell).collect()
                    })
                    .collect(),
            });
            continue;
        }
        for (cell, c) in table.cells.iter().enumerate() {
            let at = Some((c.col, c.row));
            let Some(held) = native.cells.iter().find(|x| x.coords() == at) else {
                skips.push(format!(
                    "block {block} cell {cell}: the cell is no longer in the document; it \
                     keeps its Word text"
                ));
                continue;
            };
            cells.push(CellContentIn {
                block,
                cell,
                text: content::cell_text(held),
                paragraphs: Some(paragraph_contents(&held.paragraphs)?),
            });
            cell_pictures.push(CellPicturesIn {
                block,
                cell,
                paragraphs: pictures(&held.paragraphs)?,
            });
        }
    }

    // Doc ADR 633: a paragraph's own formatting is compared with the one it
    // was opened with.
    let opened = as_opened.get_or_init(|| word.build("section"));
    let tables = found.iter().map(|(block, j)| (*block, (doc, held[*j])));
    let (was, lost) = formats::opened(opened, ir, &tables.collect(), shown);
    formats.opened = was;
    skips.extend(lost);

    // The text boxes of a placed document are page items like any other.
    let boxes = if from.is_placed() {
        Vec::new()
    } else {
        text_boxes(doc, ir)?
    };
    let structure = StructureIn {
        headers: headers(doc, ir)?,
        footnotes: notes(content::footnotes(doc), ids),
        endnotes: notes(content::endnotes(doc), ids),
        anchors,
        text_boxes: boxes,
        pictures: PicturesIn {
            body: body_pictures,
            cells: cell_pictures,
        },
        shapes: shapes(doc, ir, ids),
        places: Some(places),
        formats,
    };
    let styles = styles(doc, &word.style_tokens())?;
    let mut used = BTreeSet::new();
    let theme = ir.swatches.iter().filter(|s| s.theme.is_some());
    used.extend(theme.map(|s| s.id.clone()));
    fill_colors(&body.paragraphs, &mut used);
    for c in &cells {
        fill_colors(c.paragraphs.as_deref().unwrap_or_default(), &mut used);
    }
    style_colors(doc, &styles, &mut used);
    Ok(Read {
        content: body,
        cells,
        tables: whole,
        colors: colors(used, shown),
        styles,
        layout,
        structure,
        skips,
    })
}

fn is_empty(p: &Paragraph) -> bool {
    p.runs.iter().all(|r| r.text.is_empty())
}

/// Every master's header and footer story, with the part it shows.
fn headers(doc: &Document, ir: &LoweredDoc) -> Result<Vec<HeaderContentIn>, String> {
    let frames = ir.masters.iter().flat_map(|m| [&m.header, &m.footer]);
    frames
        .flatten()
        .filter_map(|f| Some((f, story(doc, &f.story_id)?)))
        .map(|(f, story)| {
            Ok(HeaderContentIn {
                part: f.part,
                content: story_content(&f.story_id, &story.paragraphs)?,
            })
        })
        .collect()
}

/// The body's notes in document order: by its stories, then where they are
/// referenced. A note elsewhere (on a master) is not the document's.
fn notes(notes: Vec<content::NoteContent>, stories: &[String]) -> Vec<NoteTextIn> {
    let place = |n: &content::NoteContent| stories.iter().position(|s| *s == n.story_id);
    let mut body: Vec<_> = notes
        .into_iter()
        .filter_map(|n| Some((place(&n)?, n)))
        .collect();
    body.sort_by_key(|(story, n)| (*story, n.offset));
    body.into_iter()
        .map(|(_, n)| NoteTextIn { text: n.text })
        .collect()
}

/// The text boxes on the pages, by page item.
fn text_boxes(doc: &Document, ir: &LoweredDoc) -> Result<Vec<TextBoxIn>, String> {
    ir.page_items
        .iter()
        .filter_map(|item| match &item.item {
            LoweredItemKind::TextBox { story_id, .. } => {
                Some((item, story_id, story(doc, story_id)?))
            }
            LoweredItemKind::Picture { .. } => None,
        })
        .map(|(item, id, story)| {
            Ok(TextBoxIn {
                item: item.id.clone(),
                content: story_content(id, &story.paragraphs)?,
            })
        })
        .collect()
}

/// The frames of Word's shapes as they are now: their preset while they
/// still draw it, their outline and their box.
fn shapes(doc: &Document, ir: &LoweredDoc, stories: &[String]) -> Vec<ShapeFrameIn> {
    let opened = docx_skeleton::body::native_body(ir).shapes;
    if opened.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for story in stories.iter().filter_map(|id| story(doc, id)) {
        for_each_anchored(&story.paragraphs, &mut |f| {
            let id = f.self_id.as_deref().unwrap_or_default();
            if f.anchors.is_empty() || opened.iter().all(|(o, _)| o != id) {
                return;
            }
            let preset = f.preset.as_ref().filter(|p| {
                paged_preset_geom::model::anchors_are(p, &f.anchors, &f.subpath_starts)
            });
            out.push(ShapeFrameIn {
                frame_id: id.to_string(),
                preset: preset.cloned(),
                anchors: f
                    .anchors
                    .iter()
                    .map(|a| {
                        [
                            a.anchor.0, a.anchor.1, a.left.0, a.left.1, a.right.0, a.right.1,
                        ]
                    })
                    .collect(),
                starts: f.subpath_starts.clone(),
                open: Vec::new(),
                size: f.bounds.map(|b| [b.right - b.left, b.bottom - b.top]),
            });
        });
    }
    out
}

/// Every frame anchored in the paragraphs and in their tables' cells.
fn for_each_anchored(paragraphs: &[Paragraph], f: &mut impl FnMut(&AnchoredFrame)) {
    for p in paragraphs {
        p.anchored_frames.iter().for_each(&mut *f);
        for cell in p.table.iter().flat_map(|t| &t.cells) {
            for_each_anchored(&cell.paragraphs, f);
        }
    }
}

/// Word's styles (`word_styles`) and every style made in paged: neither one
/// the import made nor the engine's own.
fn styles(doc: &Document, word_styles: &[String]) -> Result<Vec<StyleIn>, String> {
    let made_here = |id: &str| {
        let name = id.rsplit('/').next().unwrap_or(id);
        !id.contains("/docx-") && !name.starts_with('[') && !id.contains("$ID/")
    };
    let wanted = |id: &str| word_styles.iter().any(|t| t == id) || made_here(id);
    let of_word_first = |id: &str| (made_here(id), id.to_string());
    let mut out = Vec::new();
    let sheets = &doc.styles;
    for (id, d) in sheets.paragraph_styles.iter().filter(|(id, _)| wanted(id)) {
        let fields = style_fields::paragraph(d);
        out.push(style("paragraph", id, &d.name, &d.based_on, fields)?);
    }
    for (id, d) in sheets.character_styles.iter().filter(|(id, _)| wanted(id)) {
        let fields = style_fields::character(d);
        out.push(style("character", id, &d.name, &d.based_on, fields)?);
    }
    out.sort_by_cached_key(|s| of_word_first(&s.style_id));
    Ok(out)
}

fn style(
    collection: &str,
    id: &str,
    name: &Option<String>,
    based_on: &Option<String>,
    fields: Vec<(paged_mutate::PropertyPath, paged_mutate::Value)>,
) -> Result<StyleIn, String> {
    Ok(StyleIn {
        collection: collection.to_string(),
        style_id: id.to_string(),
        name: name.clone(),
        based_on: based_on.clone(),
        entries: fields
            .into_iter()
            .map(|(path, value)| {
                Ok(docx_export::StyleEntryIn {
                    path: wire(&path)?,
                    value: Some(wire(&value)?),
                })
            })
            .collect::<Result<_, String>>()?,
    })
}

fn fill_colors(paragraphs: &[ParagraphContentIn], into: &mut BTreeSet<String>) {
    let runs = paragraphs.iter().flat_map(|p| &p.runs);
    into.extend(runs.filter_map(|r| r.fill_color.clone()));
}

fn style_colors(doc: &Document, styles: &[StyleIn], into: &mut BTreeSet<String>) {
    for s in styles {
        let id = &s.style_id;
        let fill = match s.collection.as_str() {
            "paragraph" => doc.styles.paragraph_styles.get(id).map(|d| &d.fill_color),
            _ => doc.styles.character_styles.get(id).map(|d| &d.fill_color),
        };
        into.extend(fill.cloned().flatten());
    }
}

fn colors(used: BTreeSet<String>, shown: &Colors) -> Colors {
    used.into_iter()
        .filter_map(|id| Some((id.clone(), shown.get(&id)?.clone())))
        .collect()
}

/// A document that came from no Word file, as a new one is written from it:
/// its stories with text, the styles they name, and the first page.
pub fn native(doc: &Document, shown: &Colors) -> Result<NativeDocIn, String> {
    let mut stories = Vec::new();
    for s in &doc.stories {
        if !s.story.paragraphs.is_empty() {
            stories.push(story_content(&s.self_id, &s.story.paragraphs)?);
        }
    }
    let mut named = BTreeSet::new();
    let mut used = BTreeSet::new();
    for p in stories.iter().flat_map(|s| &s.paragraphs) {
        named.extend(p.paragraph_style.clone());
        named.extend(p.runs.iter().filter_map(|r| r.character_style.clone()));
    }
    for s in &stories {
        fill_colors(&s.paragraphs, &mut used);
    }
    let named: Vec<String> = named.into_iter().collect();
    let mut styles = styles(doc, &named)?;
    styles.retain(|s| named.contains(&s.style_id));
    style_colors(doc, &styles, &mut used);
    Ok(NativeDocIn {
        stories,
        styles,
        colors: colors(used, shown),
        page: first_page(doc),
    })
}

fn first_page(doc: &Document) -> Option<PageIn> {
    let (spread, page) = doc
        .spreads
        .iter()
        .find_map(|s| Some((&s.spread, s.spread.pages.first()?)))?;
    let id = page.self_id.as_deref().unwrap_or_default();
    let margins = spread
        .page_margins
        .iter()
        .find(|(page, _)| page.as_str() == id)
        .map(|(_, m)| m);
    Some(PageIn {
        width_pt: page.bounds.right - page.bounds.left,
        height_pt: page.bounds.bottom - page.bounds.top,
        margin_top_pt: margins.map(|m| m.top),
        margin_bottom_pt: margins.map(|m| m.bottom),
        margin_left_pt: margins.map(|m| m.left),
        margin_right_pt: margins.map(|m| m.right),
        ..PageIn::default()
    })
}
