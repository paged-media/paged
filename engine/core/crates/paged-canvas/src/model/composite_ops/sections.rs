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

//! The sections of a text document (engine ADR 1581): a section is a story
//! that makes pages as it grows (thoughts ADR 026), and its grow rule names
//! the masters its pages take. The break that starts one, the page it is set
//! on, and its headers and footers: the wide text frames above and below the
//! margins of those masters.

use paged_scene::ParsedMasterSpread;
use paged_wire::structure_ops::{InsertBreak, SetPageSetup, SetSectionHeaders, StoryBreak};

use super::*;
use crate::lookup::{HeaderFrame, HeaderMaster, SectionHeaders};
use crate::model::virtual_set::section_start_spec;
use crate::mutate::content_offset_to_char;

/// Two edges this close are one, in points.
const FLUSH: f32 = 0.5;

/// A section: its story and what its grow rule says.
struct Section<'a> {
    story: &'a str,
    page: &'a Page,
    spread: &'a Spread,
    rule: &'a paged_model::FlowGrowRule,
}

fn start_value(kind: StoryBreak) -> &'static str {
    match kind {
        StoryBreak::Page => "NextPage",
        StoryBreak::OddPage => "NextOddPage",
        StoryBreak::EvenPage => "NextEvenPage",
        StoryBreak::Column => "NextColumn",
        StoryBreak::Frame => "NextFrame",
        StoryBreak::Continuous => "",
    }
}

/// `[top, left, bottom, right]` of a frame on `page`, its corner the origin.
fn on_page(page: &Page, bounds: Bounds, placement: Option<[f32; 6]>) -> [f32; 4] {
    let b = crate::hit::transform_bbox(bounds, placement);
    let p = crate::hit::transform_bbox(page.bounds, page.item_transform);
    [
        b.top - p.top,
        b.left - p.left,
        b.bottom - p.top,
        b.right - p.left,
    ]
}

/// The header's frame of a master and the footer's: the widest text that
/// starts above the top margin, and the widest that ends below the bottom one.
fn bands<'a>(
    master: &'a ParsedMasterSpread,
    margins: [f32; 2],
) -> [Option<(&'a paged_model::TextFrame, [f32; 4])>; 2] {
    let Some(page) = master.spread.pages.first() else {
        return [None, None];
    };
    let height = page.bounds.height();
    let [mut header, mut footer] = [None::<(&'a paged_model::TextFrame, [f32; 4])>; 2];
    for frame in &master.spread.text_frames {
        let at = on_page(page, frame.bounds, frame.item_transform);
        let upper = (at[0] + at[2]) / 2.0 < height / 2.0;
        let (band, outside) = match upper {
            true => (&mut header, at[0] < margins[0]),
            false => (&mut footer, at[2] > height - margins[1]),
        };
        let wider = band.is_none_or(|(_, b)| at[3] - at[1] > b[3] - b[1]);
        if outside && wider {
            *band = Some((frame, at));
        }
    }
    [header, footer]
}

impl CanvasModel {
    /// The operations an edit of the document's sections is made of; `None`
    /// for another mutation.
    pub(super) fn lower_section_op(&self, mutation: &Mutation) -> Option<Ops> {
        let ops = match mutation {
            Mutation::InsertBreak(b) => self.insert_break(b),
            Mutation::SetPageSetup(s) => self.set_page_setup(s),
            Mutation::SetSectionHeaders(s) => self.set_section_headers(s),
            _ => return None,
        };
        Some(ops.map_err(|e| format!("{}: {e}", mutation.wire_tag())))
    }

    /// The document's sections, by the page each opens on.
    fn growing_sections(&self) -> Vec<Section<'_>> {
        let mut out: Vec<Section> = Vec::new();
        for s in &self.scene.spreads {
            for frame in &s.spread.text_frames {
                let Some(story) = frame.parent_story.as_deref() else {
                    continue;
                };
                if out.iter().any(|section| section.story == story) {
                    continue;
                }
                let on = self.scene.stories.iter().find(|x| x.self_id == story);
                let Some(rule) = on.and_then(|x| x.story.grow.as_ref()) else {
                    continue;
                };
                let placed = crate::hit::transform_bbox(frame.bounds, frame.item_transform);
                let here = s.spread.pages.iter().find(|page| {
                    let p = crate::hit::transform_bbox(page.bounds, page.item_transform);
                    let x = (placed.left + placed.right) / 2.0;
                    p.left <= x && x < p.right
                });
                let Some(page) = here.or(s.spread.pages.first()) else {
                    continue;
                };
                out.push(Section {
                    story,
                    page,
                    spread: &s.spread,
                    rule,
                });
            }
        }
        out
    }

    /// The top and bottom margins of the page a section opens on.
    fn section_margins(&self, section: &Section) -> [f32; 2] {
        let id = section.page.self_id.as_deref().unwrap_or_default();
        let margins = section.spread.page_margins.get(id);
        margins.map_or([0.0, 0.0], |m| [m.top, m.bottom])
    }

    /// Each section of the document with the headers and footers its pages
    /// show.
    pub(crate) fn section_headers(&self) -> Vec<SectionHeaders> {
        let sections = self.growing_sections();
        let mut out: Vec<SectionHeaders> = Vec::new();
        for section in &sections {
            let margins = self.section_margins(section);
            let master = |id: &Option<String>| {
                let master = self.scene.master_spreads.get(bare_master(id.as_deref()?))?;
                let frame = |(frame, bounds): (&paged_model::TextFrame, [f32; 4])| {
                    Some(HeaderFrame {
                        frame_id: frame.self_id.clone()?,
                        story_id: frame.parent_story.clone()?,
                        bounds,
                    })
                };
                let [header, footer] = bands(master, margins).map(|b| b.and_then(frame));
                Some(HeaderMaster {
                    master_id: master.self_id.clone(),
                    name: master.name.clone(),
                    header,
                    footer,
                })
            };
            let rule = section.rule;
            let all = master(&rule.master);
            let linked = out.last().is_some_and(|before| {
                let id = |m: &Option<HeaderMaster>| m.as_ref().map(|m| m.master_id.clone());
                id(&before.pages).is_some() && id(&before.pages) == id(&all)
            });
            out.push(SectionHeaders {
                story_id: section.story.to_string(),
                page_id: section.page.self_id.clone().unwrap_or_default(),
                margin_top: margins[0],
                margin_bottom: margins[1],
                pages: all,
                first_page: master(&rule.first_master),
                even_pages: master(&rule.even_master),
                linked_to_previous: linked,
            });
        }
        out
    }

    fn insert_break(&self, b: &InsertBreak) -> Ops {
        let paragraphs = self
            .stream_paragraphs(&b.story_id, None)
            .ok_or_else(|| format!("no text {}", b.story_id))?;
        // The paragraph the caret is in: at the end of one, that one.
        let mut end = 0u32;
        let here = paragraphs.iter().position(|p| {
            end += p.runs.iter().map(|r| r.text.len() as u32).sum::<u32>();
            let found = b.offset <= end;
            end += 1;
            found
        });
        let here = here.ok_or_else(|| format!("{} is past the end of the text", b.offset))?;
        let at = content_offset_to_char(paragraphs, b.offset);
        Ok(vec![
            Mutation::InsertText {
                story_id: b.story_id.clone(),
                offset: b.offset,
                text: "\n".into(),
                cell: None,
            },
            // The text before the break keeps its own rule. The new paragraph
            // is named by its place: an empty one before it starts at the same
            // character.
            Mutation::SetElementProperty {
                element_id: ElementId::StoryRange {
                    story_id: b.story_id.clone(),
                    start: at,
                    end: at,
                    cell: None,
                    paragraph: Some(here as u32 + 1),
                },
                path: PropertyPath::ParagraphStartParagraph,
                value: Value::Text(start_value(b.kind).into()),
            },
        ])
    }

    fn set_page_setup(&self, s: &SetPageSetup) -> Ops {
        let (spread, _, page) = self
            .page_of(&s.page)
            .ok_or_else(|| format!("no page {}", s.page.0))?;
        let was = spread.page_margins.get(&s.page.0);
        let was_margins = was.map_or([0.0; 4], |m| [m.top, m.left, m.bottom, m.right]);
        let was_size = [page.bounds.width(), page.bounds.height()];
        let [width, height] = s.size.unwrap_or(was_size);
        let [top, left, bottom, right] = s.margins.unwrap_or(was_margins);
        let sides = [top, left, bottom, right];
        if !(width > 0.0 && height > 0.0) || sides.iter().any(|m| !m.is_finite() || *m < 0.0) {
            return Err("a page has a size and margins of zero or more".into());
        }
        if top + bottom >= height || left + right >= width {
            return Err("the margins leave no room for text".into());
        }
        let differs = |a: f32, b: f32| (a - b).abs() > SAME;
        let mut ops = Vec::new();
        if differs(width, was_size[0]) || differs(height, was_size[1]) {
            let b = page.bounds;
            ops.push(Mutation::ResizePage {
                page_id: s.page.clone(),
                bounds: (b.top, b.left, b.top + height, b.left + width),
            });
        }
        let mut set = |address: &Address, path: &str, value: f32, was: f32| {
            if differs(value, was) {
                ops.push(Mutation::Set {
                    address: address.clone(),
                    path: path.into(),
                    value: Value::Length(Some(value)),
                });
            }
        };
        let number = |address: &Address, path: &str| match self.get_property_at(address, path) {
            Ok(Value::Length(Some(v))) => v,
            _ => f32::NAN,
        };
        let on = Address::Page {
            id: s.page.0.clone(),
        };
        for (path, i) in [
            ("pageMarginTop", 0),
            ("pageMarginBottom", 2),
            ("pageMarginLeft", 1),
            ("pageMarginRight", 3),
        ] {
            set(&on, path, sides[i], was_margins[i]);
        }
        let columns = s.columns.map(|n| n.max(1) as f32);
        let layout = [
            (columns, "pageColumnCount", "textFrameColumnCount"),
            (s.gutter, "pageColumnGutter", "textFrameColumnGutter"),
        ];
        for (value, path, _) in layout {
            if let Some(value) = value {
                set(&on, path, value, number(&on, path));
            }
        }
        let filled = [
            was_margins[0],
            was_margins[1],
            was_size[1] - was_margins[2],
            was_size[0] - was_margins[3],
        ];
        let sections = self.growing_sections();
        for frame in &spread.text_frames {
            let Some(id) = frame.self_id.as_deref() else {
                continue;
            };
            let [a, b, c, d, dx, dy] = frame
                .item_transform
                .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            let upright = [a, b, c, d] == [1.0, 0.0, 0.0, 1.0];
            let at = on_page(page, frame.bounds, frame.item_transform);
            let fills = at.iter().zip(filled).all(|(a, b)| (a - b).abs() <= FLUSH);
            let flows = sections.iter().any(|section| {
                Some(section.story) == frame.parent_story.as_deref()
                    && section.page.self_id == page.self_id
            });
            if !upright || !(fills || flows) {
                continue;
            }
            let corner = crate::hit::transform_bbox(page.bounds, page.item_transform);
            let (x, y) = (corner.left - dx, corner.top - dy);
            let box_ = [top, left, height - bottom, width - right];
            if at.iter().zip(box_).any(|(a, b)| differs(*a, b)) {
                ops.push(Mutation::ResizeFrame {
                    frame_id: id.to_string(),
                    bounds: (box_[0] + y, box_[1] + x, box_[2] + y, box_[3] + x),
                });
            }
            let on = Address::Frame { id: id.to_string() };
            for (value, _, path) in layout {
                if let Some(value) = value {
                    let was = number(&on, path);
                    if differs(value, was) || was.is_nan() {
                        ops.push(Mutation::Set {
                            address: on.clone(),
                            path: path.into(),
                            value: Value::Length(Some(value)),
                        });
                    }
                }
            }
        }
        Ok(ops)
    }

    // ------------------------------------------------ headers and footers

    fn set_section_headers(&self, s: &SetSectionHeaders) -> Ops {
        let sections = self.growing_sections();
        let at = sections
            .iter()
            .position(|section| section.story == s.story_id)
            .ok_or_else(|| format!("{} is no section of the document", s.story_id))?;
        let mut rules: Vec<_> = sections
            .iter()
            .map(|section| section.rule.clone())
            .collect();
        let mut made = NewMasters {
            model: self,
            ids: Vec::new(),
            ops: Vec::new(),
        };
        if let Some(link) = s.link_to_previous {
            let before = at.checked_sub(1).map(|i| rules[i].clone());
            let before = before.ok_or("the first section has none before it")?;
            let linked = before.master.is_some() && rules[at].master == before.master;
            match (link, linked) {
                (true, false) => {
                    rules[at].master = before.master;
                    rules[at].even_master = before.even_master;
                }
                (false, true) => {
                    let name = format!("Section {}", at + 1);
                    let like = before.master.unwrap_or_default();
                    rules[at].master = Some(made.like(&like, name, &sections[at])?);
                }
                _ => {}
            }
        }
        match (s.different_first_page, rules[at].first_master.is_some()) {
            (Some(true), false) => {
                let like = rules[at].master.clone();
                let like = like.ok_or("the section has no headers and footers")?;
                let name = format!("Section {} First Page", at + 1);
                rules[at].first_master = Some(made.like(&like, name, &sections[at])?);
            }
            (Some(false), true) => rules[at].first_master = None,
            _ => {}
        }
        if let Some(differ) = s.different_odd_even {
            for i in 0usize..rules.len() {
                let Some(like) = rules[i].master.clone().filter(|_| differ) else {
                    rules[i].even_master = None;
                    continue;
                };
                if rules[i].even_master.is_some() {
                    continue;
                }
                // Linked to the one before it, it has that one's even pages.
                let before = i.checked_sub(1).map(|b| &rules[b]);
                let shared = before.filter(|b| b.master == rules[i].master);
                rules[i].even_master = match shared.and_then(|b| b.even_master.clone()) {
                    Some(id) => Some(id),
                    None => {
                        let name = format!("Section {} Even Page", i + 1);
                        Some(made.like(&like, name, &sections[i])?)
                    }
                };
            }
        }
        let mut ops = made.ops;
        for (section, rule) in sections.iter().zip(rules) {
            if *section.rule != rule {
                ops.push(Mutation::SetFlowGrowRule {
                    story_id: section.story.to_string(),
                    grow: true,
                    max_pages: rule.max_pages,
                    copy_frame_options: Some(rule.copy_frame_options),
                    master: rule.master,
                    first_master: rule.first_master,
                    even_master: rule.even_master,
                    section_start: Some(section_start_spec(rule.section_start)),
                });
            }
        }
        Ok(ops)
    }
}

/// The masters an operation makes.
struct NewMasters<'a> {
    model: &'a CanvasModel,
    ids: Vec<String>,
    ops: Vec<Mutation>,
}

impl NewMasters<'_> {
    /// A master of the size of `like`, with an empty header and an empty
    /// footer where that one has them: its id.
    fn like(&mut self, like: &str, name: String, section: &Section) -> Result<String, String> {
        let masters = &self.model.scene.master_spreads;
        let like = masters
            .get(bare_master(like))
            .ok_or_else(|| format!("no master {like}"))?;
        let page = like.spread.pages.first().ok_or("the master has no page")?;
        let id = (1..)
            .map(|n| format!("headers{n}"))
            .find(|id| !masters.contains_key(id) && !self.ids.contains(id))
            .expect("the numbers do not run out");
        self.ids.push(id.clone());
        self.ops.push(Mutation::CreateMaster {
            master: id.clone(),
            name: Some(name),
            width_pt: page.bounds.width(),
            height_pt: page.bounds.height(),
            duplicate_of: None,
        });
        let margins = self.model.section_margins(section);
        for (_, [top, left, bottom, right]) in bands(like, margins).into_iter().flatten() {
            self.ops.push(Mutation::OnMaster {
                master: id.clone(),
                mutation: Box::new(Mutation::InsertTextFrame {
                    page_id: PageId(id.clone()),
                    bounds: (top, left, bottom, right),
                }),
            });
        }
        Ok(id)
    }
}
