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

//! Type on a path keeps its story on every host kind.
//!
//! The model holds a text path on a Rectangle, a Polygon and a
//! GraphicLine. One on an Oval (type on a circle) or a TextFrame is
//! carried through in its source element; its story, which no model frame
//! names, was counted an orphan and left out of the package, so the saved
//! path named a story that was gone.

use crate::pkg;

use idml_export::write_idml;

const BOX: &str = r#"<Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray><PathPointType Anchor="100 100" LeftDirection="100 100" RightDirection="100 100"/><PathPointType Anchor="300 100" LeftDirection="300 100" RightDirection="300 100"/><PathPointType Anchor="300 300" LeftDirection="300 300" RightDirection="300 300"/><PathPointType Anchor="100 300" LeftDirection="100 300" RightDirection="100 300"/></PathPointArray></GeometryPathType></PathGeometry></Properties>"#;

const PATH_STORY: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
<Story Self="st2"><ParagraphStyleRange><CharacterStyleRange><Content>Round and round</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#;

/// A page with a text frame (story `st1`) and `host`, an element of kind
/// `kind` carrying a text path of story `st2`.
fn source(kind: &str, extra_attrs: &str) -> Vec<u8> {
    let spread = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="tf1" ParentStory="st1" GeometricBounds="600 100 700 400" ItemTransform="1 0 0 1 0 0"/>
<{kind} Self="host" {extra_attrs} ItemTransform="1 0 0 1 0 0">{BOX}<TextPath Self="tp1" ParentStory="st2" TextAlignment="BaselineTextAlignment" StartBracket="0" EndBracket="800"/></{kind}>
</Spread></idPkg:Spread>"#
    );
    pkg::package(&[
        (
            "designmap.xml",
            &pkg::designmap(r#"<idPkg:Story src="Stories/Story_st2.xml"/>"#),
        ),
        ("Resources/Styles.xml", pkg::STYLES),
        ("Spreads/Spread_s1.xml", &spread),
        ("Stories/Story_st1.xml", &pkg::story(pkg::STORY_BODY)),
        ("Stories/Story_st2.xml", PATH_STORY),
    ])
}

fn has_story(doc: &paged_scene::Document, id: &str) -> bool {
    doc.stories.iter().any(|s| s.self_id == id)
}

/// Open, change something unrelated (so parts are rewritten, not copied),
/// save, and read the result: the path, its story part and the designmap's
/// reference to it are all there.
fn round_trips(kind: &str, extra_attrs: &str) {
    let src = source(kind, extra_attrs);
    let mut doc = pkg::open(&src);
    assert!(has_story(&doc, "st2"), "{kind}: the source story is read");
    doc.spreads[0].spread.text_frames[0].bounds.right += 10.0;
    let out = write_idml(&doc, &src).expect("write");

    let spread = pkg::entry(&out, "Spreads/Spread_s1.xml").expect("spread");
    assert_eq!(
        spread
            .matches(r#"<TextPath Self="tp1" ParentStory="st2""#)
            .count(),
        1,
        "{kind}: the path is written once:\n{spread}"
    );
    assert!(
        pkg::names(&out)
            .iter()
            .any(|n| n == "Stories/Story_st2.xml"),
        "{kind}: the path's story part is written: {:?}",
        pkg::names(&out)
    );
    let designmap = pkg::entry(&out, "designmap.xml").expect("designmap");
    assert!(
        designmap.contains("Stories/Story_st2.xml"),
        "{kind}: the designmap names the story:\n{designmap}"
    );
    let story = pkg::entry(&out, "Stories/Story_st2.xml").expect("story");
    assert!(story.contains("Round and round"), "{kind}:\n{story}");

    let again = pkg::open(&out);
    assert!(has_story(&again, "st2"), "{kind}: the story reads back");
    // And a second save of the saved package keeps it too.
    let twice = write_idml(&again, &out).expect("second write");
    assert!(has_story(&pkg::open(&twice), "st2"), "{kind}: second save");
}

#[test]
fn a_path_on_an_oval_keeps_its_story() {
    round_trips("Oval", "");
}

#[test]
fn a_path_on_a_text_frame_keeps_its_story() {
    round_trips(
        "TextFrame",
        r#"ParentStory="st1" GeometricBounds="100 100 300 300""#,
    );
}

#[test]
fn a_path_on_a_rectangle_a_polygon_and_a_line_keeps_its_story() {
    for kind in ["Rectangle", "Polygon", "GraphicLine"] {
        round_trips(kind, "");
    }
}

/// The story of a path whose host was deleted is an orphan, as before.
#[test]
fn the_story_of_a_deleted_oval_is_dropped_with_it() {
    let src = source("Oval", "");
    let mut doc = pkg::open(&src);
    doc.spreads[0].spread.ovals.clear();
    doc.spreads[0]
        .spread
        .frames_in_order
        .retain(|f| !matches!(f, idml_import::FrameRef::Oval(_)));
    let out = write_idml(&doc, &src).expect("write");
    let spread = pkg::entry(&out, "Spreads/Spread_s1.xml").expect("spread");
    assert!(!spread.contains("<TextPath"), "{spread}");
    assert!(
        !pkg::names(&out)
            .iter()
            .any(|n| n == "Stories/Story_st2.xml"),
        "{:?}",
        pkg::names(&out)
    );
}
