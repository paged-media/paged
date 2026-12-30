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

//! The operations on a slide deck (engine ADR 1580) and on a document's
//! structure (engine ADR 1581). A deck is a document whose pages and masters
//! have slide labels: the cases put them on a sample.

use super::*;
use paged_model::media::{MediaItem, MediaKind, MediaSource};
use paged_wire::slide_ops as slide;
use paged_wire::structure_ops as ops;
use serde_json::json;

const LAYOUTS: [&str; 2] = ["sweepA", "sweepB"];

fn apply(m: &mut CanvasModel, op: Mutation) -> Option<ElementId> {
    m.apply_mutation(&op)
        .unwrap_or_else(|e| panic!("{op:?}: {e:?}"))
        .created_id
}

fn label(data: serde_json::Value) -> Vec<(String, String)> {
    let label = json!({ "v": 1, "data": data }).to_string();
    vec![(paged_deck::LABEL_KEY.into(), label)]
}

/// The first page as a slide on the first of two layouts, each with a title.
fn deck(m: &mut CanvasModel) -> PageId {
    let page = first_page(m);
    for layout in LAYOUTS {
        apply(
            m,
            Mutation::CreateMaster {
                master: layout.into(),
                name: None,
                width_pt: 612.0,
                height_pt: 792.0,
                duplicate_of: None,
            },
        );
        let scene = m.scene_mut();
        let master = scene.master_spreads.values_mut();
        let master = master.into_iter().find(|s| s.self_id.ends_with(layout));
        let spread = &mut master.expect("the layout").spread;
        let own = spread.pages[0].self_id.clone().expect("its page");
        let data = label(json!({ "master": { "kind": "layout" } }));
        spread.labels.insert(own, data);
        placeholder(m, layout, "title");
    }
    let spreads = &mut m.scene_mut().spreads;
    let on = label(json!({ "layout": LAYOUTS[0] }));
    spreads[0].spread.labels.insert(page.0.clone(), on);
    show_master(m, LAYOUTS[0]);
    page
}

fn show_master(m: &mut CanvasModel, master: &str) {
    let page = first_page(m);
    let master = Some(format!("MasterSpread/{master}"));
    apply(m, Mutation::ApplyMasterToPage { page, master });
}

fn placeholder(m: &mut CanvasModel, layout: &str, role: &str) -> ElementId {
    let insert = Mutation::InsertPlaceholder(slide::InsertPlaceholder {
        layout: layout.into(),
        role: role.into(),
        bounds: None,
    });
    apply(m, insert).expect("a placeholder")
}

/// The slide with its layout's title as a shape of its own that says "Title".
fn titled(m: &mut CanvasModel) -> (PageId, String) {
    let page = deck(m);
    let on_it = slide::SetSlideLayout {
        slides: vec![page.clone()],
        layout: LAYOUTS[0].into(),
    };
    apply(m, Mutation::SetSlideLayout(on_it));
    let spread = &m.scene().spreads[0].spread;
    let shapes = paged_deck::placeholders(spread, &spread.frames_in_order);
    let title = paged_deck::self_id(spread, shapes[0].items[0]);
    let frame = title.expect("the title").to_string();
    write(m, &frame, "Title");
    (page, frame)
}

fn write(m: &mut CanvasModel, frame: &str, text: &str) -> String {
    let masters = m.scene().master_spreads.values().map(|s| &s.spread);
    let spreads = m.scene().spreads.iter().map(|s| &s.spread);
    let mut frames = masters.chain(spreads).flat_map(|s| &s.text_frames);
    let frame = frames.find(|f| f.self_id.as_deref() == Some(frame));
    let story_id = frame.and_then(|f| f.parent_story.clone()).expect("a story");
    apply(
        m,
        Mutation::InsertText {
            story_id: story_id.clone(),
            offset: 0,
            text: text.into(),
            cell: None,
        },
    );
    story_id
}

pub(super) fn structure_cases(c: &mut Vec<Case>) {
    slide_cases(c);
    placeholder_cases(c);
    section_cases(c);
    item_cases(c);
}

fn slide_cases(c: &mut Vec<Case>) {
    c.push(paints("InsertSlide", "layout", |m| {
        let page = deck(m);
        Mutation::InsertSlide(slide::InsertSlide {
            after_page_id: Some(page),
            layout: None,
        })
    }));
    c.push(paints("DeleteSlides", "layout", |m| {
        let page = deck(m);
        apply(
            m,
            Mutation::InsertSlide(slide::InsertSlide {
                after_page_id: None,
                layout: None,
            }),
        );
        Mutation::DeleteSlides { slides: vec![page] }
    }));
    c.push(paints("SetSlideLayout", "layout", |m| {
        let (page, title) = titled(m);
        apply(
            m,
            Mutation::MoveFrame {
                frame_id: title,
                transform: [1.0, 0.0, 0.0, 1.0, 40.0, 60.0],
            },
        );
        Mutation::SetSlideLayout(slide::SetSlideLayout {
            slides: vec![page],
            layout: LAYOUTS[1].into(),
        })
    }));
    c.push(paints("ResetSlides", "layout", |m| {
        let (page, title) = titled(m);
        apply(
            m,
            Mutation::MoveFrame {
                frame_id: title,
                transform: [1.0, 0.0, 0.0, 1.0, 40.0, 60.0],
            },
        );
        Mutation::ResetSlides { slides: vec![page] }
    }));
    c.push(inert(
        "SetSlideSection",
        "layout",
        "a section is a label on its first slide",
        |m| {
            Mutation::SetSlideSection(slide::SetSlideSection {
                slide: deck(m),
                name: Some("Start".into()),
            })
        },
    ));
    c.push(paints("ApplySlideTheme", "geometry", |m| {
        deck(m);
        let spec = SwatchSpec {
            self_id: Some("Color/accent1".into()),
            name: Some("Accent 1".into()),
            space: "RGB".into(),
            value: vec![10.0, 200.0, 30.0],
            model: None,
            alternate_space: None,
            alternate_value: Vec::new(),
            alpha: None,
            pattern: None,
            theme_ref: None,
            tint: None,
        };
        apply(m, Mutation::CreateSwatch { spec });
        let box_ = add_rect(m, (400.0, 300.0, 500.0, 420.0));
        fill(m, &ElementId::Rectangle(box_), "Color/accent1");
        let slots = [
            "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5",
            "accent6", "hlink", "folHlink",
        ];
        Mutation::ApplySlideTheme {
            theme: slide::SlideTheme {
                name: "Sweep".into(),
                colors: slots.map(|s| (s.into(), "CC0033".into())).to_vec(),
                major: "Inter".into(),
                minor: "Inter".into(),
                variant: None,
            },
        }
    }));
}

fn placeholder_cases(c: &mut Vec<Case>) {
    c.push(inert(
        "InsertPlaceholder",
        "layout",
        "a layout's placeholder is no content of its slides",
        |m| {
            deck(m);
            Mutation::InsertPlaceholder(slide::InsertPlaceholder {
                layout: LAYOUTS[0].into(),
                role: "body".into(),
                bounds: None,
            })
        },
    ));
    c.push(paints("DeletePlaceholder", "layout", |m| {
        let (_, title) = titled(m);
        Mutation::DeletePlaceholder {
            item: ElementId::TextFrame(title),
        }
    }));
    c.push(paints("SetPlaceholderStyle", "layout", |m| {
        // The slide's title follows its layout's.
        titled(m);
        let layouts = m.scene().master_spreads.values();
        let layout = layouts
            .into_iter()
            .find(|s| s.self_id.ends_with(LAYOUTS[0]));
        let layout = layout.and_then(|s| s.spread.text_frames[0].self_id.clone());
        let title = layout.expect("its title");
        Mutation::SetPlaceholderStyle(slide::SetPlaceholderStyle {
            item: ElementId::TextFrame(title),
            writes: vec![paged_wire::composite_ops::TextWrite {
                path: "characterFontSize".into(),
                value: Value::Length(Some(61.0)),
                extent: None,
            }],
        })
    }));
    c.push(paints("SetSmartArtText", "layout", |m| {
        let frame = add_text_frame(m, (400.0, 60.0, 700.0, 500.0));
        write(m, &frame, "One");
        let shape = json!({
            "frame": "diagram",
            "smartart": { "points": [{ "id": "a", "depth": 0, "text": "One" }] },
            "dgm": { "shape": "s", "points": [["a", 1]] },
        });
        let labels = &mut m.scene_mut().spreads[0].spread.labels;
        labels.insert(frame.clone(), label(shape));
        Mutation::SetSmartArtText(slide::SetSmartArtText {
            item: ElementId::TextFrame(frame),
            point: "a".into(),
            text: "Two".into(),
        })
    }));
}

fn section_cases(c: &mut Vec<Case>) {
    c.push(paints("InsertBreak", "layout", |m| {
        let frame = add_text_frame(m, (400.0, 60.0, 700.0, 500.0));
        let story_id = write(m, &frame, "One two");
        Mutation::InsertBreak(ops::InsertBreak {
            story_id,
            offset: 4,
            kind: ops::StoryBreak::Page,
        })
    }));
    c.push(paints("SetPageSetup", "layout", |m| {
        Mutation::SetPageSetup(ops::SetPageSetup {
            page: first_page(m),
            size: Some([500.0, 400.0]),
            margins: None,
            columns: None,
            gutter: None,
        })
    }));
    c.push(paints("SetSectionHeaders", "layout", |m| {
        // The section's pages show a header; its first page is to have its
        // own, which is empty.
        apply(
            m,
            Mutation::CreateMaster {
                master: "sweepHead".into(),
                name: None,
                width_pt: 612.0,
                height_pt: 792.0,
                duplicate_of: None,
            },
        );
        let heads = m.scene().master_spreads.values();
        let head = heads.into_iter().find(|s| s.self_id.ends_with("sweepHead"));
        let page = head.and_then(|s| s.spread.pages[0].self_id.clone());
        let insert = Mutation::InsertTextFrame {
            page_id: PageId(page.expect("its page")),
            bounds: (4.0, 60.0, 30.0, 500.0),
        };
        let on_master = Mutation::OnMaster {
            master: "sweepHead".into(),
            mutation: Box::new(insert),
        };
        let head = apply(m, on_master);
        write(m, head.expect("a header").raw_id(), "Header");
        show_master(m, "sweepHead");
        let frame = add_text_frame(m, (60.0, 60.0, 700.0, 500.0));
        let story_id = write(m, &frame, "One");
        apply(
            m,
            Mutation::SetFlowGrowRule {
                story_id: story_id.clone(),
                grow: true,
                max_pages: None,
                copy_frame_options: None,
                master: Some("sweepHead".into()),
                first_master: None,
                even_master: None,
                section_start: None,
            },
        );
        Mutation::SetSectionHeaders(ops::SetSectionHeaders {
            story_id,
            different_first_page: Some(true),
            different_odd_even: None,
            link_to_previous: None,
        })
    }));
}

fn item_cases(c: &mut Vec<Case>) {
    c.push(paints("InsertMedia", "layout", |m| {
        Mutation::InsertMedia(ops::InsertMedia {
            page_id: first_page(m),
            media: MediaItem::new(
                MediaKind::Movie,
                MediaSource::Link {
                    uri: "https://example.org/a.mp4".into(),
                },
            ),
            poster: Some(ByteBuf(tiny_png())),
            size: None,
            center: None,
        })
    }));
    c.push(paints("ReplaceItem", "geometry", |m| {
        let old = add_rect(m, (400.0, 300.0, 460.0, 380.0));
        let new = ElementId::Rectangle(add_rect(m, (420.0, 320.0, 500.0, 420.0)));
        let snippet = m.export_elements(std::slice::from_ref(&new));
        apply(m, Mutation::DeleteItems { items: vec![new] });
        Mutation::ReplaceItem(ops::ReplaceItem {
            item: ElementId::Rectangle(old),
            snippet: snippet.expect("a copy").0,
        })
    }));
}
