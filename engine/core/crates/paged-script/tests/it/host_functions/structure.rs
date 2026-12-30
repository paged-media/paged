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
//! structure (engine ADR 1581): what a script passes and reads back. What each
//! does to a document is `paged-canvas`'s `slide_ops` and `structure_ops`
//! tests'.

use super::text::story_text;
use super::*;
use paged_canvas::channel::Mutation;

const KEY: &str = "x-paged:media.paged.slide";

/// A deck of one slide on layout `l`, which holds a title: the model and the
/// slide's id. A second layout, `l2`, holds nothing.
fn deck() -> (CanvasModel, String) {
    let mut m = blank();
    let pid = page_id(&mut m);
    for layout in ["l", "l2"] {
        m.apply_mutation(&Mutation::CreateMaster {
            master: layout.into(),
            name: None,
            width_pt: 612.0,
            height_pt: 792.0,
            duplicate_of: None,
        })
        .expect("a layout");
    }
    let labels = |data: &str| vec![(KEY.to_string(), format!(r#"{{"v":1,"data":{data}}}"#))];
    let scene = m.scene_mut();
    for master in scene.master_spreads.values_mut() {
        let page = master.spread.pages[0].self_id.clone().unwrap();
        let label = labels(r#"{"master":{"kind":"layout"}}"#);
        master.spread.labels.insert(page, label);
    }
    let slide = labels(r#"{"layout":"l"}"#);
    scene.spreads[0].spread.labels.insert(pid.clone(), slide);
    ok(&mut m, "paged.insertPlaceholder('l', 'title')");
    (m, pid)
}

fn slides(m: &mut CanvasModel) -> Vec<String> {
    let pages = ok(
        m,
        "JSON.stringify(JSON.parse(paged.pages()).map((p) => p.selfId))",
    );
    serde_json::from_str(last_line(&pages)).expect("ids")
}

#[test]
fn insert_slide() {
    covers!("script:paged.insertSlide");
    let (mut m, first) = deck();
    let made = ok(
        &mut m,
        &format!("paged.insertSlide({{ after: {first:?} }})"),
    );
    let last = ok(&mut m, "paged.insertSlide()");
    assert_eq!(slides(&mut m), [first.clone(), made, last]);
    let on_other = ok(&mut m, "paged.insertSlide({ layout: 'l2' })");
    assert_eq!(slides(&mut m)[3], on_other);
    throws(
        &mut m,
        "paged.insertSlide({ layout: 'none' })",
        "no layout none",
    );
    throws(
        &mut m,
        "paged.insertSlide({ before: 1 })",
        "unknown field `before`",
    );
}

#[test]
fn delete_slides() {
    covers!("script:paged.deleteSlides");
    let (mut m, first) = deck();
    let made = ok(&mut m, "paged.insertSlide()");
    writes(&mut m, &format!("paged.deleteSlides([{made:?}])"), "true");
    assert_eq!(slides(&mut m), std::slice::from_ref(&first));
    throws(
        &mut m,
        &format!("paged.deleteSlides([{first:?}])"),
        "at least one slide",
    );
    throws(&mut m, "paged.deleteSlides()", "slides:");
}

#[test]
fn set_slide_layout_and_reset_slides() {
    covers!("script:paged.setSlideLayout");
    covers!("script:paged.resetSlides");
    let (mut m, _) = deck();
    let slide = ok(&mut m, "paged.insertSlide({ layout: 'l2' })");
    writes(
        &mut m,
        &format!("paged.setSlideLayout([{slide:?}], 'l')"),
        "true",
    );
    let frame = &m.scene().spreads[1].spread.text_frames[0];
    let title = frame.self_id.clone().expect("the title");
    refuses(&mut m, &format!("paged.resetSlides([{slide:?}])"), "true");
    ok(
        &mut m,
        &format!("paged.moveFrame({title:?}, [1, 0, 0, 1, 90, 90])"),
    );
    writes(&mut m, &format!("paged.resetSlides([{slide:?}])"), "true");
    throws(&mut m, "paged.resetSlides(['none'])", "no slide none");
    throws(
        &mut m,
        &format!("paged.setSlideLayout([{slide:?}])"),
        "layout:",
    );
}

#[test]
fn set_slide_section() {
    covers!("script:paged.setSlideSection");
    let (mut m, first) = deck();
    let set = |name: &str| format!("paged.setSlideSection({first:?}, {name})");
    refuses(&mut m, &set("null"), "true");
    writes(&mut m, &set("'Start'"), "true");
    writes(&mut m, &set("null"), "true");
    throws(&mut m, &set("7"), "name:");
}

#[test]
fn placeholders() {
    covers!("script:paged.insertPlaceholder");
    covers!("script:paged.setPlaceholderStyle");
    covers!("script:paged.deletePlaceholder");
    let (mut m, _) = deck();
    let body = ok(
        &mut m,
        "paged.insertPlaceholder('l', 'body', [10, 10, 90, 300])",
    );
    assert!(body.starts_with("textFrame:"), "{body}");
    throws(
        &mut m,
        "paged.insertPlaceholder('l', 'poem')",
        "not a placeholder",
    );
    writes(
        &mut m,
        &format!(
            "paged.setPlaceholderStyle({body:?}, [{{ path: 'characterFontSize', value: 31 }}])"
        ),
        "true",
    );
    throws(
        &mut m,
        &format!(
            "paged.setPlaceholderStyle({body:?}, [{{ path: 'characterFontSize', value: 'x' }}])"
        ),
        "characterFontSize:",
    );
    throws(
        &mut m,
        &format!(
            "paged.setPlaceholderStyle({body:?}, [{{ path: 'frameBounds', value: [0, 0, 9, 9] }}])"
        ),
        "no such readable path",
    );
    writes(
        &mut m,
        &format!("paged.deletePlaceholder({body:?})"),
        "true",
    );
    throws(
        &mut m,
        &format!("paged.deletePlaceholder({body:?})"),
        "no such page item",
    );
}

#[test]
fn apply_slide_theme() {
    covers!("script:paged.applySlideTheme");
    let (mut m, _) = deck();
    let theme = r#"{ name: 'Red', major: 'Futura', minor: 'Avenir',
        colors: [['dk1','000000'],['lt1','FFFFFF'],['dk2','111111'],['lt2','EEEEEE'],
          ['accent1','FF0000'],['accent2','00FF00'],['accent3','0000FF'],['accent4','FFFF00'],
          ['accent5','00FFFF'],['accent6','FF00FF'],['hlink','0000AA'],['folHlink','AA00AA']] }"#;
    let apply = format!("paged.applySlideTheme({theme})");
    writes(&mut m, &apply, "true");
    refuses(&mut m, &apply, "true");
    throws(&mut m, "paged.applySlideTheme({ name: 'Red' })", "theme:");
}

#[test]
fn set_smart_art_text() {
    covers!("script:paged.setSmartArtText");
    let (mut m, pid) = deck();
    let shape = ok(
        &mut m,
        &format!("paged.insertTextFrame({pid:?}, [10, 10, 90, 90])"),
    );
    throws(
        &mut m,
        &format!("paged.setSmartArtText({shape:?}, 'a', 'One')"),
        "in no SmartArt diagram",
    );
}

#[test]
fn insert_break() {
    covers!("script:paged.insertBreak");
    let (mut m, _, _, sid) = with_story("Grüße");
    writes(
        &mut m,
        &format!("paged.insertBreak({sid:?}, 4, 'oddPage')"),
        "true",
    );
    let text = json_of(&story_text(&mut m, &sid));
    assert_eq!(text["value"], "Grü\nße");
    let read = format!("paged.get('storyRange:{sid}@3..4', 'paragraphStartParagraph')");
    assert_eq!(json_of(&ok(&mut m, &read))["value"], "NextOddPage");
    throws(
        &mut m,
        &format!("paged.insertBreak({sid:?}, 4, 'chapter')"),
        "unknown variant `chapter`",
    );
}

#[test]
fn set_page_setup() {
    covers!("script:paged.setPageSetup");
    let mut m = blank();
    let pid = page_id(&mut m);
    writes(
        &mut m,
        &format!("paged.setPageSetup({pid:?}, {{ size: [300, 400], margins: [20, 30, 40, 50], columns: 2, gutter: 9 }})"),
        "true",
    );
    let page = json_of(&ok(&mut m, "paged.pages()"))[0].clone();
    assert_eq!(page["sizePt"], serde_json::json!([300.0, 400.0]));
    assert_eq!(page["marginLeftPt"], 30.0);
    assert_eq!(page["columnCount"], 2);
    refuses(
        &mut m,
        &format!("paged.setPageSetup({pid:?}, {{ columns: 2 }})"),
        "true",
    );
    throws(
        &mut m,
        &format!("paged.setPageSetup({pid:?}, {{ margins: [200, 0, 200, 0] }})"),
        "no room for text",
    );
}

#[test]
fn set_section_headers() {
    covers!("script:paged.setSectionHeaders");
    let (mut m, _, _, sid) = with_story("One");
    m.apply_mutation(&Mutation::CreateMaster {
        master: "head".into(),
        name: None,
        width_pt: 612.0,
        height_pt: 792.0,
        duplicate_of: None,
    })
    .expect("a master");
    let set =
        |on: bool| format!("paged.setSectionHeaders({sid:?}, {{ differentFirstPage: {on} }})");
    throws(&mut m, &set(true), "is no section of the document");
    ok(
        &mut m,
        &format!("paged.setFlowGrowRule({sid:?}, true, null, true, {{ master: 'head' }})"),
    );
    writes(&mut m, &set(true), "true");
    let read = json_of(&ok(&mut m, "paged.lookup({ kind: 'sectionHeaders' })"));
    let section = &read["answer"][0];
    assert_eq!(section["pages"]["masterId"], "head");
    assert_eq!(section["firstPage"]["name"], "Section 1 First Page");
    refuses(&mut m, &set(true), "true");
}

#[test]
fn insert_media() {
    covers!("script:paged.insertMedia");
    let mut m = blank();
    let pid = page_id(&mut m);
    let media = "{ kind: 'movie', source: { type: 'link', uri: 'https://example.org/a.mp4' } }";
    let frame = ok(
        &mut m,
        &format!("paged.insertMedia({pid:?}, {media}, {{ size: [200, 100], center: [150, 80] }})"),
    );
    assert!(frame.starts_with("rectangle:"), "{frame}");
    let bounds = json_of(&ok(&mut m, &format!("paged.get({frame:?}, 'frameBounds')")));
    let expected = serde_json::json!([30.0, 50.0, 130.0, 250.0]);
    assert_eq!(bounds["value"], expected);
    let kept = json_of(&ok(&mut m, &format!("paged.get({frame:?}, 'frameMedia')")));
    assert_eq!(kept["value"]["kind"], "movie");
    throws(
        &mut m,
        &format!("paged.insertMedia({pid:?}, {{ kind: 'movie' }})"),
        "media:",
    );
}

#[test]
fn replace_item() {
    covers!("script:paged.replaceItem");
    let mut m = blank();
    let pid = page_id(&mut m);
    let old = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [10, 10, 50, 50])"),
    );
    let from = ok(
        &mut m,
        &format!("paged.insertOval({pid:?}, [20, 20, 90, 90])"),
    );
    let id = from.split_once(':').expect("an address").1.to_string();
    let copy = m.export_elements(&[paged_canvas::ElementId::Oval(id)]);
    let snippet = copy.expect("a copy").0;
    let new = ok(&mut m, &format!("paged.replaceItem({old:?}, {snippet:?})"));
    assert!(new.starts_with("oval:"), "{new}");
    throws(
        &mut m,
        &format!("paged.replaceItem({old:?}, {snippet:?})"),
        "no such item on a page",
    );
}
