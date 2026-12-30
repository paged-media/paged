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

//! Engine ADR 1581 — breaks, page setup, the headers and footers of a
//! section, media and an item in another's place. The document: two pages,
//! each the start of a section whose story makes pages as it grows. The first
//! section shows master `m1` and on its first page `m0`, the second `m2`.

use crate::item_sets::{once, package, refusal, unchanged};
use paged_canvas::channel::Mutation;
use paged_canvas::lookup::{LookupAnswer, LookupQuery, SectionHeaders};
use paged_canvas::{CanvasModel, ElementId, PageId};
use paged_model::media::{MediaItem, MediaKind, MediaSource};
use paged_model::StartParagraph;
use paged_wire::structure_ops::*;

const STORY: &str = r#"<ParagraphStyleRange StartParagraph="NextOddPage"><CharacterStyleRange><Content>Öne two</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange><CharacterStyleRange><Content>three</Content></CharacterStyleRange></ParagraphStyleRange>"#;

fn text_frame(id: &str, [top, left, bottom, right]: [u32; 4]) -> String {
    format!(
        r#"<TextFrame Self="{id}" ParentStory="{id}s" GeometricBounds="{top} {left} {bottom} {right}" ItemTransform="1 0 0 1 0 0"/>"#
    )
}

fn document() -> CanvasModel {
    let master = |id: &str, bands: &[(&str, [u32; 4])]| {
        let frames: String = bands.iter().map(|(id, at)| text_frame(id, *at)).collect();
        format!(
            r#"<MasterSpread Self="{id}" Name="{id} name" PageCount="1"><Page Self="{id}pg" GeometricBounds="0 0 300 400"/>{frames}</MasterSpread>"#
        )
    };
    let page = |n: u32, master: &str, rest: &str| {
        let frame = text_frame(&format!("f{n}"), [50, 40, 250, 360]);
        format!(
            r#"<Spread Self="s{n}" PageCount="1"><Page Self="p{n}" GeometricBounds="0 0 300 400" AppliedMaster="{master}"><MarginPreference Top="50" Bottom="50" Left="40" Right="40" ColumnCount="1" ColumnGutter="12"/></Page>{frame}{rest}</Spread>"#
        )
    };
    let header = [20, 40, 50, 360];
    let footer = [255, 40, 285, 360];
    // The letterhead's own box is above the margin too, but narrower.
    let m0 = master("m0", &[("logo", [10, 40, 50, 120]), ("h0", header)]);
    let m1 = master("m1", &[("h1", header), ("n1", footer)]);
    let m2 = master("m2", &[("h2", header), ("n2", footer)]);
    let first = page(
        "1".parse().unwrap(),
        "m0",
        r#"<Rectangle Self="a" GeometricBounds="0 0 9 9"/><Group Self="g"><Rectangle Self="g1" GeometricBounds="0 0 9 9"/><Rectangle Self="g2" GeometricBounds="0 20 9 30"/></Group><Rectangle Self="b" GeometricBounds="0 0 9 9"/>"#,
    );
    let second = page(2, "m2", "");
    let stories = ["f1", "f2", "logo", "h0", "h1", "n1", "h2", "n2"].map(|id| {
        let text = if id == "f1" { STORY } else { "" };
        let body = format!(r#"<Story Self="{id}s">{text}</Story>"#);
        (format!("Stories/{id}s.xml"), body)
    });
    let mut parts = vec![
        ("MasterSpread", "MasterSpreads/m0.xml", m0.as_str()),
        ("MasterSpread", "MasterSpreads/m1.xml", m1.as_str()),
        ("MasterSpread", "MasterSpreads/m2.xml", m2.as_str()),
        ("Spread", "Spreads/1.xml", first.as_str()),
        ("Spread", "Spreads/2.xml", second.as_str()),
    ];
    parts.extend(
        stories
            .iter()
            .map(|(p, b)| ("Story", p.as_str(), b.as_str())),
    );
    let mut m = package(&parts);
    for (story, master, first) in [("f1s", "m1", Some("m0")), ("f2s", "m2", None)] {
        m.apply_mutation(&Mutation::SetFlowGrowRule {
            story_id: story.into(),
            grow: true,
            max_pages: None,
            copy_frame_options: Some(true),
            master: Some(master.into()),
            first_master: first.map(str::to_string),
            even_master: None,
            section_start: None,
        })
        .expect("it grows");
    }
    m
}

fn sections(m: &CanvasModel) -> Vec<SectionHeaders> {
    match m.lookup(&LookupQuery::SectionHeaders) {
        LookupAnswer::SectionHeaders(sections) => sections,
        other => panic!("{other:?}"),
    }
}

/// The masters of each section: its pages', its first page's, its even ones'.
fn masters(m: &CanvasModel) -> Vec<[String; 3]> {
    let name =
        |m: Option<paged_canvas::lookup::HeaderMaster>| m.map_or("-".into(), |m| m.master_id);
    let of = |s: SectionHeaders| [s.pages, s.first_page, s.even_pages].map(name);
    sections(m).into_iter().map(of).collect()
}

fn paragraphs(m: &CanvasModel) -> Vec<(String, Option<StartParagraph>)> {
    let story = m.scene().stories.iter().find(|s| s.self_id == "f1s");
    let story = &story.expect("the story").story;
    let of = |p: &paged_model::Paragraph| {
        let text = p.runs.iter().map(|r| r.text.as_str()).collect();
        (text, p.start_paragraph)
    };
    story.paragraphs.iter().map(of).collect()
}

#[test]
fn the_text_after_a_break_starts_over() {
    let mut m = document();
    let insert = |offset, kind| {
        Mutation::InsertBreak(InsertBreak {
            story_id: "f1s".into(),
            offset,
            kind,
        })
    };
    let odd = Some(StartParagraph::NextOddPage);
    // Behind the "Ö", which is two bytes, and "ne".
    once(&mut m, insert(4, StoryBreak::Page));
    let page = Some(StartParagraph::NextPage);
    let text = |t: &str, start| (t.to_string(), start);
    let split = [text("Öne", odd), text(" two", page), text("three", None)];
    assert_eq!(paragraphs(&m), split);
    m.undo();
    // At the start of a paragraph the new one before it is empty.
    once(&mut m, insert(9, StoryBreak::Column));
    let column = Some(StartParagraph::NextColumn);
    let split = [text("Öne two", odd), text("", None), text("three", column)];
    assert_eq!(paragraphs(&m), split);
    m.undo();
    // What goes on behind the break does not take the rule before it.
    once(&mut m, insert(0, StoryBreak::Continuous));
    let split = [text("", odd), text("Öne two", None), text("three", None)];
    assert_eq!(paragraphs(&m), split);
    let past = refusal(&mut m, insert(99, StoryBreak::Page));
    assert_eq!(past, "insertBreak: 99 is past the end of the text");
}

#[test]
fn a_page_setup_takes_the_text_with_it() {
    let mut m = document();
    let setup = |size, margins, columns| {
        Mutation::SetPageSetup(SetPageSetup {
            page: PageId("p1".into()),
            size,
            margins,
            columns,
            gutter: None,
        })
    };
    once(
        &mut m,
        setup(
            Some([500.0, 700.0]),
            Some([60.0, 70.0, 80.0, 90.0]),
            Some(2),
        ),
    );
    let spread = &m.scene().spreads[0].spread;
    let page = &spread.pages[0];
    assert_eq!((page.bounds.width(), page.bounds.height()), (500.0, 700.0));
    let margins = &spread.page_margins["p1"];
    let sides = [margins.top, margins.left, margins.bottom, margins.right];
    assert_eq!(sides, [60.0, 70.0, 80.0, 90.0]);
    assert_eq!(margins.column_count, 2);
    let frame = &spread.text_frames[0];
    let b = frame.bounds;
    assert_eq!(
        [b.top, b.left, b.bottom, b.right],
        [60.0, 70.0, 620.0, 410.0]
    );
    assert_eq!(frame.column_count, Some(2));
    let same = setup(Some([500.0, 700.0]), None, Some(2));
    unchanged(&mut m, same);
    let none = refusal(&mut m, setup(None, Some([400.0, 0.0, 300.0, 0.0]), None));
    assert_eq!(none, "setPageSetup: the margins leave no room for text");
}

fn headers(story: &str) -> SetSectionHeaders {
    SetSectionHeaders {
        story_id: story.into(),
        different_first_page: None,
        different_odd_even: None,
        link_to_previous: None,
    }
}

#[test]
fn a_section_names_its_headers_and_footers() {
    let m = document();
    let [one, two] = &sections(&m)[..] else {
        panic!("two sections");
    };
    assert_eq!((one.story_id.as_str(), one.page_id.as_str()), ("f1s", "p1"));
    assert_eq!((one.margin_top, one.margin_bottom), (50.0, 50.0));
    let first = one.first_page.as_ref().unwrap();
    assert_eq!(first.name.as_deref(), Some("m0 name"));
    let header = first.header.as_ref().unwrap();
    assert_eq!(
        (header.frame_id.as_str(), header.story_id.as_str()),
        ("h0", "h0s")
    );
    assert_eq!(header.bounds, [20.0, 40.0, 50.0, 360.0]);
    assert!(first.footer.is_none());
    let footer = two.pages.as_ref().unwrap().footer.as_ref().unwrap();
    assert_eq!(footer.frame_id, "n2");
    assert!(!one.linked_to_previous && !two.linked_to_previous);
}

#[test]
fn a_first_page_of_its_own_starts_empty() {
    let mut m = document();
    let set = |story: &str, on| {
        Mutation::SetSectionHeaders(SetSectionHeaders {
            different_first_page: Some(on),
            ..headers(story)
        })
    };
    unchanged(&mut m, set("f1s", true));
    once(&mut m, set("f1s", false));
    assert_eq!(masters(&m)[0], ["m1", "-", "-"]);
    once(&mut m, set("f2s", true));
    let two = sections(&m).remove(1);
    let first = two.first_page.unwrap();
    assert_eq!(first.name.as_deref(), Some("Section 2 First Page"));
    let own = two.pages.unwrap();
    let place = |f: &Option<paged_canvas::lookup::HeaderFrame>| f.as_ref().unwrap().bounds;
    assert_eq!(place(&first.header), place(&own.header));
    assert_eq!(place(&first.footer), place(&own.footer));
    let story = first.header.unwrap().story_id;
    let story = m.scene().stories.iter().find(|s| s.self_id == story);
    let text = &story.unwrap().story.paragraphs;
    assert!(text
        .iter()
        .all(|p| p.runs.iter().all(|r| r.text.is_empty())));
    // The page shows it.
    let shown = m.pages().into_iter().find(|p| p.self_id == "p2").unwrap();
    assert_eq!(shown.applied_master, Some(first.master_id));
    let none = refusal(&mut m, set("h1s", true));
    assert_eq!(none, "setSectionHeaders: h1s is no section of the document");
}

#[test]
fn odd_and_even_pages_differ_in_the_whole_document() {
    let mut m = document();
    let set = |on| {
        Mutation::SetSectionHeaders(SetSectionHeaders {
            different_odd_even: Some(on),
            ..headers("f1s")
        })
    };
    once(&mut m, set(true));
    assert_eq!(
        masters(&m),
        [["m1", "m0", "headers1"], ["m2", "-", "headers2"]]
    );
    let names: Vec<_> = sections(&m)
        .into_iter()
        .map(|s| s.even_pages.unwrap().name.unwrap())
        .collect();
    assert_eq!(names, ["Section 1 Even Page", "Section 2 Even Page"]);
    unchanged(&mut m, set(true));
    once(&mut m, set(false));
    assert_eq!(masters(&m), [["m1", "m0", "-"], ["m2", "-", "-"]]);
}

#[test]
fn a_linked_section_shows_what_the_one_before_it_shows() {
    let mut m = document();
    let set = |story: &str, on| {
        Mutation::SetSectionHeaders(SetSectionHeaders {
            link_to_previous: Some(on),
            ..headers(story)
        })
    };
    once(&mut m, set("f2s", true));
    assert_eq!(masters(&m)[1], ["m1", "-", "-"]);
    assert!(sections(&m)[1].linked_to_previous);
    // Linked sections share their even pages too.
    once(
        &mut m,
        Mutation::SetSectionHeaders(SetSectionHeaders {
            different_odd_even: Some(true),
            ..headers("f2s")
        }),
    );
    assert_eq!(masters(&m)[1], ["m1", "-", "headers1"]);
    once(&mut m, set("f2s", false));
    assert_eq!(masters(&m)[1], ["headers2", "-", "headers1"]);
    let first = refusal(&mut m, set("f1s", true));
    assert_eq!(
        first,
        "setSectionHeaders: the first section has none before it"
    );
}

fn movie() -> MediaItem {
    let path = "paged/core/media/one.mp4".into();
    MediaItem::new(MediaKind::Movie, MediaSource::Part { path })
}

#[test]
fn a_medium_is_a_frame_that_fits_its_page() {
    let mut m = document();
    let insert = |media, size, center| {
        Mutation::InsertMedia(InsertMedia {
            page_id: PageId("p1".into()),
            media,
            poster: None,
            size,
            center,
        })
    };
    let made = m
        .apply_mutation(&insert(movie(), None, None))
        .expect("applies");
    let Some(ElementId::Rectangle(id)) = made.created_id else {
        panic!("a frame");
    };
    let frame = |m: &CanvasModel, id: &str| {
        let mut frames = m.scene().spreads[0].spread.rectangles.iter();
        frames
            .find(|r| r.self_id.as_deref() == Some(id))
            .unwrap()
            .clone()
    };
    let placed = frame(&m, &id);
    // 480 × 270 on a page 400 wide.
    let b = placed.bounds;
    assert_eq!(
        [b.top, b.left, b.bottom, b.right],
        [37.5, 0.0, 262.5, 400.0]
    );
    assert_eq!(placed.media, Some(movie()));
    m.undo().expect("one step");
    let sound = MediaItem {
        kind: MediaKind::Sound,
        ..movie()
    };
    once(&mut m, insert(sound, None, Some([50.0, 60.0])));
    let b = m.scene().spreads[0]
        .spread
        .rectangles
        .last()
        .unwrap()
        .bounds;
    assert_eq!([b.top, b.left, b.bottom, b.right], [42.0, 32.0, 78.0, 68.0]);
}

#[test]
fn another_item_takes_the_place_of_one() {
    let mut m = document();
    let order = |m: &CanvasModel| -> Vec<&'static str> {
        let spread = &m.scene().spreads[0].spread;
        let kind = |r: &paged_model::FrameRef| match r {
            paged_model::FrameRef::Group(_) => "group",
            paged_model::FrameRef::Rectangle(_) => "rectangle",
            _ => "text",
        };
        spread.frames_in_order.iter().map(kind).collect()
    };
    let before = ["text", "rectangle", "group", "rectangle"];
    assert_eq!(order(&m), before);
    let group = ElementId::Group("g".into());
    let copy = m.export_elements(std::slice::from_ref(&group));
    let snippet = copy.expect("a copy").0;
    let replace = |item| {
        Mutation::ReplaceItem(ReplaceItem {
            item,
            snippet: snippet.clone(),
        })
    };
    once(&mut m, replace(group.clone()));
    assert_eq!(order(&m), before);
    let groups = &m.scene().spreads[0].spread.groups;
    assert!(groups.iter().all(|g| g.self_id.as_deref() != Some("g")));
    let gone = refusal(&mut m, replace(group));
    assert_eq!(gone, "replaceItem: g: no such item on a page");
}
