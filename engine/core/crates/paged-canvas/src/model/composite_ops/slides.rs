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

//! The operations on a slide deck (engine ADR 1580): what PowerPoint does
//! when a slide, a layout or a section changes, in the page operations it is
//! made of. What makes a page a slide is read by `paged-deck`.

use std::collections::BTreeSet;

use paged_deck::{Data, Placeholder, LABEL_KEY, MODULE};
use paged_scene::ParsedMasterSpread;
use paged_wire::slide_ops::{
    InsertPlaceholder, InsertSlide, SetPlaceholderStyle, SetSlideLayout, SetSlideSection,
};
use serde_json::{json, Value as Json};

use super::*;
use crate::model::item_ops::frame_of;
use crate::scope::element_of;

fn new_page() -> PageId {
    PageId("$h:slide".into())
}

fn set_label(page: PageId, data: Data) -> Mutation {
    Mutation::SetPageMetadata {
        page,
        key: LABEL_KEY.into(),
        value: paged_deck::envelope(data),
        caller: Some(MODULE.into()),
    }
}

/// The section a slide's label starts: its id and its name.
fn section_start(label: &Data) -> Option<(&str, &str)> {
    let section = label.get("section")?;
    Some((section.get("id")?.as_str()?, section.get("name")?.as_str()?))
}

/// A slide: its page, the spread it is on and its label.
struct Slide<'a> {
    id: &'a str,
    page: &'a Page,
    spread: &'a Spread,
    label: Data,
}

impl<'a> Slide<'a> {
    fn on(spread: &'a Spread) -> Vec<Slide<'a>> {
        let slide = |page: &'a Page| {
            let id = page.self_id.as_deref()?;
            Some(Slide {
                id,
                page,
                spread,
                label: paged_deck::label(spread, id).unwrap_or_default(),
            })
        };
        spread.pages.iter().filter_map(slide).collect()
    }

    /// Its layout, as the page or, in a deck made before pages said it, its
    /// label has it.
    fn layout(&self) -> Option<&str> {
        let kept = || paged_deck::text(&self.label, "layout").map(bare_master);
        applied(self.page).or_else(kept)
    }

    /// Its own placeholders.
    fn placeholders(&self) -> Vec<Placeholder> {
        let items = top_level(self.spread);
        if self.spread.pages.len() < 2 {
            return paged_deck::placeholders(self.spread, &items);
        }
        let here = |r: &FrameRef| {
            let (_, bounds, placement) = frame_of(self.spread, *r)?;
            let (x, y) = (
                (bounds.left + bounds.right) / 2.0,
                (bounds.top + bounds.bottom) / 2.0,
            );
            let [a, b, c, d, e, f] = placement.unwrap_or(IDENTITY);
            let (x, y) = (a * x + c * y + e, b * x + d * y + f);
            let (left, top) = page_corner(self.page);
            let (w, h) = (self.page.bounds.width(), self.page.bounds.height());
            Some((left..left + w).contains(&x) && (top..top + h).contains(&y))
        };
        let items: Vec<FrameRef> = items
            .into_iter()
            .filter(|r| here(r).unwrap_or(false))
            .collect();
        paged_deck::placeholders(self.spread, &items)
    }
}

const IDENTITY: [f32; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// A page's top left corner on its spread.
fn page_corner(page: &Page) -> (f32, f32) {
    let [a, b, c, d, e, f] = page.item_transform.unwrap_or(IDENTITY);
    let (x, y) = (page.bounds.left, page.bounds.top);
    (a * x + c * y + e, b * x + d * y + f)
}

/// The items of a spread no group holds, back to front.
fn top_level(spread: &Spread) -> Vec<FrameRef> {
    let order = match spread.frames_in_order.is_empty() {
        true => paged_mutate::implicit_order(spread),
        false => spread.frames_in_order.clone(),
    };
    order
        .into_iter()
        .filter(|r| group_around(spread, *r).is_none())
        .collect()
}

fn master_page(master: &ParsedMasterSpread) -> Option<(&str, &Page)> {
    let page = master.spread.pages.first()?;
    Some((page.self_id.as_deref()?, page))
}

/// Whether a master spread is a layout, and not a slide master.
fn is_layout(master: &ParsedMasterSpread) -> bool {
    let Some((id, page)) = master_page(master) else {
        return false;
    };
    let label = paged_deck::label(&master.spread, id);
    let kind = label.as_ref().and_then(|l| l.get("master")?.get("kind"));
    match kind.and_then(Json::as_str) {
        Some(kind) => kind != "master",
        None => applied(page).is_some(),
    }
}

fn placeholders_of(master: &ParsedMasterSpread) -> Vec<Placeholder> {
    paged_deck::placeholders(&master.spread, &top_level(&master.spread))
}

fn ids_of<'a>(spread: &Spread, of: impl Iterator<Item = &'a Placeholder>) -> Vec<String> {
    of.flat_map(|p| &p.items)
        .filter_map(|item| paged_deck::self_id(spread, *item))
        .map(str::to_string)
        .collect()
}

/// `(kind, item)` when two items are of the same kind.
fn same_kind(a: FrameRef, b: FrameRef) -> bool {
    std::mem::discriminant(&a) == std::mem::discriminant(&b)
}

/// The text of a placeholder's frame, its story's id.
fn story_of(spread: &Spread, placeholder: &Placeholder) -> Option<String> {
    let frame = placeholder.items.iter().find_map(|item| match item {
        FrameRef::TextFrame(i) => spread.text_frames.get(*i),
        _ => None,
    })?;
    frame.parent_story.clone()
}

/// What is written into a new placeholder of a layout, and where PowerPoint
/// puts one, in parts of the page: x, y, width, height.
fn new_placeholder(role: &str) -> Option<(&'static str, [f32; 4])> {
    const BODY: [f32; 4] = [0.07, 0.27, 0.86, 0.58];
    Some(match role {
        "title" => ("Click to edit Master title style", [0.07, 0.06, 0.86, 0.18]),
        "body" => ("Click to edit Master text styles", BODY),
        "pic" => ("Picture", BODY),
        "chart" => ("Chart", BODY),
        "tbl" => ("Table", BODY),
        "media" => ("Media", BODY),
        "dt" => ("Date", [0.07, 0.9, 0.22, 0.06]),
        "ftr" => ("Footer", [0.34, 0.9, 0.32, 0.06]),
        "sldNum" => ("#", [0.71, 0.9, 0.22, 0.06]),
        _ => return None,
    })
}

/// A section's id in PowerPoint's form that none of `taken` has. It is made
/// from what is asked, so the same edit of the same deck gives the same one.
fn section_id(slide: &str, name: &str, taken: &BTreeSet<&str>) -> String {
    let hash = |seed: u64| {
        let bytes = slide.bytes().chain([0]).chain(name.bytes());
        bytes.fold(0xcbf2_9ce4_8422_2325 ^ seed, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
        })
    };
    let made = |n: u64| {
        let (a, b) = (hash(2 * n), hash((2 * n + 1) << 32));
        format!(
            "{{{:08X}-{:04X}-4{:03X}-{:04X}-{:012X}}}",
            a >> 32,
            (a >> 16) & 0xffff,
            a & 0xfff,
            0x8000 | ((b >> 48) & 0x3fff),
            b & 0xffff_ffff_ffff
        )
    };
    (0..)
        .map(made)
        .find(|id| !taken.contains(id.as_str()))
        .expect("the numbers do not run out")
}

impl CanvasModel {
    /// The operations an edit of a slide deck is made of; `None` for another
    /// mutation.
    pub(super) fn lower_slide_op(&self, mutation: &Mutation) -> Option<Ops> {
        let ops = match mutation {
            Mutation::InsertSlide(i) => self.insert_slide(i),
            Mutation::DeleteSlides { slides } => self.delete_slides(slides),
            Mutation::SetSlideLayout(s) => self.set_slide_layout(s),
            Mutation::ResetSlides { slides } => self.reset_slides(slides),
            Mutation::SetSlideSection(s) => self.set_slide_section(s),
            Mutation::InsertPlaceholder(i) => self.insert_placeholder(i),
            Mutation::DeletePlaceholder { item } => self.delete_placeholder(item),
            Mutation::SetPlaceholderStyle(s) => self.set_placeholder_style(s),
            Mutation::ApplySlideTheme { theme } => self.apply_slide_theme(theme),
            Mutation::SetSmartArtText(s) => self.set_smart_art_text(s),
            _ => return None,
        };
        Some(ops.map_err(|e| format!("{}: {e}", mutation.wire_tag())))
    }

    /// The deck's slides in order; refused when the document is no deck.
    fn slides(&self) -> Result<Vec<Slide<'_>>, String> {
        if !paged_deck::is_deck(&self.scene) {
            return Err("this document is not a slide deck".into());
        }
        let spreads = self.scene.spreads.iter();
        Ok(spreads.flat_map(|s| Slide::on(&s.spread)).collect())
    }

    /// The slides `ids` name, each once, in the deck's order.
    fn slides_named(&self, ids: &[PageId]) -> Result<Vec<Slide<'_>>, String> {
        let mut slides = self.slides()?;
        if let Some(id) = ids.iter().find(|id| !slides.iter().any(|s| s.id == id.0)) {
            return Err(format!("no slide {}", id.0));
        }
        slides.retain(|s| ids.iter().any(|id| id.0 == s.id));
        Ok(slides)
    }

    /// Layout `id`; refused for a slide master.
    fn layout_named(&self, id: &str) -> Result<&ParsedMasterSpread, String> {
        let master = self.scene.master_spreads.get(bare_master(id));
        let master = master.ok_or_else(|| format!("no layout {id}"))?;
        match is_layout(master) {
            true => Ok(master),
            false => {
                let name = master.name.as_deref().unwrap_or(id);
                Err(format!("{name} is a slide master, not a layout"))
            }
        }
    }

    fn insert_slide(&self, i: &InsertSlide) -> Ops {
        let slides = self.slides()?;
        let after = match &i.after_page_id {
            Some(id) => {
                let slide = slides.iter().find(|s| s.id == id.0);
                Some(slide.ok_or_else(|| format!("no slide {}", id.0))?)
            }
            None => slides.last(),
        };
        let layout = match &i.layout {
            Some(id) => Some(self.layout_named(id)?),
            None => after
                .and_then(|s| s.layout())
                .and_then(|id| self.scene.master_spreads.get(id)),
        };
        let mut ops = vec![Mutation::InsertPage {
            after_page_id: after.map(|s| PageId(s.id.into())),
            master_id: layout.map(|l| l.self_id.clone()),
        }];
        let Some(layout) = layout.filter(|l| is_layout(l)) else {
            return Ok(ops);
        };
        let placeholders = placeholders_of(layout);
        let copied = placeholders.iter().filter(|p| !p.role.is_footer());
        let copied = ids_of(&layout.spread, copied);
        ops.push(Mutation::BindCreated {
            handle: "slide".into(),
        });
        if !copied.is_empty() {
            ops.push(Mutation::OverrideMasterItems {
                page: new_page(),
                items: copied,
                empty_text: true,
            });
        }
        ops.push(Mutation::SetPageOverrides {
            page: new_page(),
            overrides: ids_of(&layout.spread, placeholders.iter()),
        });
        let label = Data::from_iter([("layout".into(), json!(layout.self_id))]);
        ops.push(set_label(new_page(), label));
        Ok(ops)
    }

    fn delete_slides(&self, ids: &[PageId]) -> Ops {
        let slides = self.slides()?;
        let going = self.slides_named(ids)?;
        if going.len() == slides.len() {
            return Err("a deck keeps at least one slide".into());
        }
        let mut ops = Vec::new();
        // The section whose first slide went, until a slide that stays
        // starts one or takes it.
        let mut homeless: Option<&Json> = None;
        for slide in &slides {
            let starts = section_start(&slide.label).and(slide.label.get("section"));
            if going.iter().any(|g| g.id == slide.id) {
                homeless = starts.or(homeless);
                continue;
            }
            let Some(section) = homeless.take().filter(|_| starts.is_none()) else {
                continue;
            };
            let mut label = slide.label.clone();
            label.insert("section".into(), section.clone());
            ops.push(set_label(PageId(slide.id.into()), label));
        }
        ops.extend(going.iter().map(|s| Mutation::DeletePage {
            page_id: PageId(s.id.into()),
        }));
        Ok(ops)
    }

    /// What puts each item of `slide`'s `mine` where the item of the same
    /// kind of its layout's `theirs` is.
    fn place_like(
        &self,
        slide: &Slide,
        mine: &Placeholder,
        layout: &ParsedMasterSpread,
        theirs: &Placeholder,
    ) -> Vec<Mutation> {
        let (from, to) = (
            master_page(layout).map_or((0.0, 0.0), |(_, page)| page_corner(page)),
            page_corner(slide.page),
        );
        let mut ops = Vec::new();
        for item in &mine.items {
            let twin = theirs.items.iter().find(|t| same_kind(**t, *item));
            let place = |spread, r| {
                let (_, bounds, placement) = frame_of(spread, r)?;
                Some((bounds, placement.unwrap_or(IDENTITY)))
            };
            let Some((bounds, mut transform)) = twin.and_then(|t| place(&layout.spread, *t)) else {
                continue;
            };
            transform[4] += to.0 - from.0;
            transform[5] += to.1 - from.1;
            let Some((was_bounds, was)) = place(slide.spread, *item) else {
                continue;
            };
            let Some(element_id) = element_of(slide.spread, *item) else {
                continue;
            };
            if was.iter().zip(transform).any(|(a, b)| (a - b).abs() > SAME) {
                ops.push(Mutation::MoveFrame {
                    frame_id: element_id.raw_id().to_string(),
                    transform,
                });
            }
            let edges = |b: Bounds| [b.top, b.left, b.bottom, b.right];
            let (is, was) = (edges(bounds), edges(was_bounds));
            if is.iter().zip(was).any(|(a, b)| (a - b).abs() > SAME) {
                ops.push(Mutation::SetElementProperty {
                    element_id,
                    path: PropertyPath::FrameBounds,
                    value: Value::Bounds(is),
                });
            }
        }
        ops
    }

    fn set_slide_layout(&self, s: &SetSlideLayout) -> Ops {
        let slides = self.slides_named(&s.slides)?;
        let layout = self.layout_named(&s.layout)?;
        let placeholders = placeholders_of(layout);
        let mut ops = Vec::new();
        for slide in &slides {
            let page = || PageId(slide.id.into());
            ops.push(Mutation::ApplyMasterToPage {
                page: page(),
                master: Some(layout.self_id.clone()),
            });
            let own = slide.placeholders();
            let mut missing = Vec::new();
            for theirs in &placeholders {
                match own.iter().find(|p| p.role.fills(&theirs.role)) {
                    Some(mine) => ops.extend(self.place_like(slide, mine, layout, theirs)),
                    None if theirs.role.is_footer() => {}
                    None => missing.push(theirs),
                }
            }
            let items = ids_of(&layout.spread, missing.into_iter());
            if !items.is_empty() {
                ops.push(Mutation::OverrideMasterItems {
                    page: page(),
                    items,
                    empty_text: true,
                });
            }
            ops.push(Mutation::SetPageOverrides {
                page: page(),
                overrides: ids_of(&layout.spread, placeholders.iter()),
            });
            let mut label = slide.label.clone();
            label.insert("layout".into(), json!(layout.self_id));
            ops.push(set_label(page(), label));
        }
        Ok(ops)
    }

    fn reset_slides(&self, ids: &[PageId]) -> Ops {
        let mut ops = Vec::new();
        for slide in &self.slides_named(ids)? {
            let id = slide
                .layout()
                .ok_or_else(|| format!("slide {} has no layout", slide.id))?;
            let layout = self.layout_named(id)?;
            let placeholders = placeholders_of(layout);
            for mine in &slide.placeholders() {
                let theirs = placeholders.iter().find(|t| mine.role.fills(&t.role));
                if let Some(theirs) = theirs {
                    ops.extend(self.place_like(slide, mine, layout, theirs));
                }
            }
        }
        Ok(ops)
    }

    fn set_slide_section(&self, s: &SetSlideSection) -> Ops {
        let slides = self.slides()?;
        let at = slides
            .iter()
            .position(|slide| slide.id == s.slide.0)
            .ok_or_else(|| format!("no slide {}", s.slide.0))?;
        let mut label = slides[at].label.clone();
        let own = section_start(&label).map(|(id, name)| (id.to_string(), name.to_string()));
        match (&s.name, own) {
            (None, None) => return Ok(Vec::new()),
            (None, Some(_)) => {
                label.remove("section");
            }
            (Some(name), own) => {
                // A copy of a section's first slide has its id, and starts
                // none of its own.
                let starts = |slides: &'_ [Slide]| -> BTreeSet<String> {
                    let ids = slides.iter().filter_map(|s| section_start(&s.label));
                    ids.map(|(id, _)| id.to_string()).collect()
                };
                let before = starts(&slides[..at]);
                let kept = own.filter(|(id, _)| !before.contains(id));
                if kept.as_ref().is_some_and(|(_, was)| was == name) {
                    return Ok(Vec::new());
                }
                let all = starts(&slides);
                let taken = all.iter().map(String::as_str).collect();
                let id = kept.map(|(id, _)| id);
                let id = id.unwrap_or_else(|| section_id(&s.slide.0, name, &taken));
                label.insert("section".into(), json!({ "id": id, "name": name }));
            }
        }
        Ok(vec![set_label(s.slide.clone(), label)])
    }

    // ------------------------------------------------------ placeholders

    fn insert_placeholder(&self, i: &InsertPlaceholder) -> Ops {
        let master = self.scene.master_spreads.get(bare_master(&i.layout));
        let master = master.ok_or_else(|| format!("no layout {}", i.layout))?;
        let (page_id, page) = master_page(master).ok_or("the layout has no page")?;
        let (prompt, [x, y, w, h]) = new_placeholder(&i.role)
            .ok_or_else(|| format!("{:?}: not a placeholder a layout can have", i.role))?;
        let [top, left, bottom, right] = i.bounds.unwrap_or_else(|| {
            let (width, height) = (page.bounds.width(), page.bounds.height());
            [y * height, x * width, (y + h) * height, (x + w) * width]
        });
        if !(bottom > top && right > left) {
            return Err("bounds are [top, left, bottom, right]".into());
        }
        // A title has no index, and what has none counts as the first.
        let used: BTreeSet<u64> = placeholders_of(master)
            .iter()
            .map(|p| p.role.idx.unwrap_or(0))
            .collect();
        let idx = (i.role != "title").then(|| (1..).find(|n| !used.contains(n)));
        let placeholder = json!({ "type": i.role, "idx": idx.flatten() });
        let on_master = |mutation| Mutation::OnMaster {
            master: master.self_id.clone(),
            mutation: Box::new(mutation),
        };
        let mut ops = vec![
            on_master(Mutation::InsertTextFrame {
                page_id: PageId(page_id.into()),
                bounds: (top, left, bottom, right),
            }),
            Mutation::BindCreated {
                handle: "placeholder".into(),
            },
            Mutation::InsertText {
                story_id: "$h:placeholder".into(),
                offset: 0,
                text: prompt.into(),
                cell: None,
            },
            on_master(Mutation::SetPluginMetadata {
                element_id: ElementId::TextFrame("$h:placeholder".into()),
                key: LABEL_KEY.into(),
                value: paged_deck::envelope(Data::from_iter([("placeholder".into(), placeholder)])),
                caller: Some(MODULE.into()),
            }),
        ];
        // Its prompt is no content of the slides and layouts that show the
        // master.
        let masters = self.scene.master_spreads.values().map(|s| &s.spread);
        let spreads = self.scene.spreads.iter().map(|s| &s.spread);
        let pages = masters.chain(spreads).flat_map(|s| &s.pages);
        let mut shown_on: Vec<&Page> = pages
            .filter(|p| applied(p) == Some(master.self_id.as_str()))
            .collect();
        shown_on.sort_by_key(|p| p.self_id.as_deref());
        for page in shown_on {
            let hidden = page.override_list.iter().cloned();
            ops.push(Mutation::SetPageOverrides {
                page: PageId(page.self_id.clone().unwrap_or_default()),
                overrides: hidden.chain(["$h:placeholder".into()]).collect(),
            });
        }
        Ok(ops)
    }

    /// The spread that holds `item` (a master's id with it), the placeholder
    /// `item` is part of and its place among the spread's.
    fn placeholder_with(
        &self,
        item: &ElementId,
    ) -> Result<(Option<&str>, &Spread, Placeholder), String> {
        let pages = self.scene.spreads.iter().map(|s| (None, &s.spread));
        let masters = self.scene.master_spreads.values();
        let masters = masters.map(|m| (Some(m.self_id.as_str()), &m.spread));
        for (master, spread) in pages.chain(masters) {
            let is_item = |r: &FrameRef| element_of(spread, *r).as_ref() == Some(item);
            let items = top_level(spread);
            if !items.iter().any(is_item) {
                continue;
            }
            let found = paged_deck::placeholders(spread, &items);
            let found = found.into_iter().find(|p| p.items.iter().any(is_item));
            let found = found.ok_or_else(|| format!("{} is no placeholder", item.raw_id()))?;
            return Ok((master, spread, found));
        }
        Err(format!("{}: no such page item", item.raw_id()))
    }

    fn delete_placeholder(&self, item: &ElementId) -> Ops {
        let (master, spread, placeholder) = self.placeholder_with(item)?;
        let items = placeholder.items.iter();
        let items = items.filter_map(|r| element_of(spread, *r)).collect();
        let delete = Mutation::DeleteItems { items };
        Ok(vec![match master {
            Some(master) => Mutation::OnMaster {
                master: master.into(),
                mutation: Box::new(delete),
            },
            None => delete,
        }])
    }

    fn set_placeholder_style(&self, s: &SetPlaceholderStyle) -> Ops {
        let (master, spread, placeholder) = self.placeholder_with(&s.item)?;
        let master = master.ok_or("the placeholder is a slide's, not a layout's")?;
        // The first letter of a text, and all of it.
        let ranges = |story: &str| {
            let paragraphs = self.stream_paragraphs(story, None)?;
            let runs = paragraphs.iter().flat_map(|p| &p.runs);
            let end: u32 = runs.map(|r| r.text.chars().count() as u32).sum();
            let range = |end| Address::StoryRange {
                story_id: story.to_string(),
                start: 0,
                end,
                cell: None,
                paragraph: None,
            };
            (end > 0).then(|| (range(1), range(end)))
        };
        let look = |letter: &Address| -> Result<Vec<Value>, String> {
            let read = |path: &str| self.get_property_at(letter, path);
            let values = s.writes.iter().map(|w| read(&w.path));
            values.collect::<Result<_, _>>().map_err(|e| e.to_string())
        };
        let (letter, all) = story_of(spread, &placeholder)
            .and_then(|story| ranges(&story))
            .ok_or("the placeholder has no text")?;
        let was = look(&letter)?;
        let mut texts = vec![all];
        for slide in &self.slides()? {
            if applied(slide.page) != Some(master) {
                continue;
            }
            let own = slide.placeholders();
            let made_from_it = own.iter().filter(|p| p.role.fills(&placeholder.role));
            for (letter, all) in made_from_it
                .filter_map(|p| story_of(slide.spread, p))
                .filter_map(|story| ranges(&story))
            {
                if look(&letter)? == was {
                    texts.push(all);
                }
            }
        }
        Ok(texts
            .into_iter()
            .flat_map(|address| {
                s.writes.iter().map(move |w| Mutation::Set {
                    address: address.clone(),
                    path: w.path.clone(),
                    value: w.value.clone(),
                })
            })
            .collect())
    }
}
