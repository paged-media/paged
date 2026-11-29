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

#[cfg(feature = "mutations")]
#[test]
fn a_set_target_travels_as_an_address_string_and_the_v70_object_still_parses() {
    let m = Mutation::Set {
        address: Address::Swatch {
            id: "Color/Red".into(),
        },
        path: "tint".into(),
        value: paged_mutate::Value::Number(50.0),
    };
    let json = serde_json::to_string(&m).unwrap();
    assert!(json.contains(r#""address":"swatch:Color/Red""#), "{json}");
    let back: Mutation = serde_json::from_str(&json).unwrap();
    assert!(matches!(
        back,
        Mutation::Set {
            address: Address::Swatch { .. },
            ..
        }
    ));
    // deprecated: the protocol-70 target object
    let legacy: Mutation = serde_json::from_str(
        r#"{"op":"set","args":{"address":{"kind":"cell","storyId":"Story/s","tableId":"ut","row":1,"col":2},"path":"rowSpan","value":{"type":"number","value":2}}}"#,
    )
    .unwrap();
    match legacy {
        Mutation::Set { address, .. } => assert_eq!(address.to_string(), "cell:ut/1,2"),
        other => panic!("{other:?}"),
    }
    // a selector is not a target
    assert!(serde_json::from_str::<Mutation>(
        r#"{"op":"set","args":{"address":"frame[name=x]","path":"name","value":{"type":"text","value":"y"}}}"#
    )
    .is_err());
}

#[test]
fn every_virtual_target_maps_to_an_address_and_back() {
    let targets = vec![
        VirtualTarget::Doc,
        VirtualTarget::Page {
            page_id: "p".into(),
        },
        VirtualTarget::Layer {
            layer_id: "l".into(),
        },
        VirtualTarget::Master {
            master_id: "m".into(),
        },
        VirtualTarget::Story {
            story_id: "Story/s".into(),
        },
        VirtualTarget::Field {
            story_id: "Story/s".into(),
            offset: 3,
        },
        VirtualTarget::Swatch {
            swatch_id: "Color/Red".into(),
        },
        VirtualTarget::Gradient {
            gradient_id: "Gradient/g".into(),
        },
        VirtualTarget::ColorGroup {
            group_id: "ColorGroup/c".into(),
        },
        VirtualTarget::NumberingList {
            list_id: "NumberingList/n".into(),
        },
        VirtualTarget::Style {
            family: StyleFamily::Object,
            style_id: "ObjectStyle/o".into(),
        },
        VirtualTarget::Section {
            section_id: "s".into(),
        },
        VirtualTarget::Guide {
            guide_id: "Guide/Spread/u1/0".into(),
        },
        VirtualTarget::Condition {
            condition_id: "Condition/c".into(),
        },
        VirtualTarget::TextVariable {
            variable_id: "dTextVariablenX".into(),
        },
        VirtualTarget::Spread {
            spread_id: "sp".into(),
        },
        VirtualTarget::ConditionSet {
            set_id: "cs".into(),
        },
        VirtualTarget::Hyperlink {
            hyperlink_id: "h".into(),
        },
        VirtualTarget::Element {
            element_id: ElementId::Oval("o".into()),
        },
    ];
    for t in targets {
        let a = Address::from(t.clone());
        let back = VirtualTarget::from_address_direct(&a).unwrap();
        if matches!(t, VirtualTarget::Style { .. }) {
            // a display name may stand for the Self: the document decides
            assert_eq!(back, None, "{a}");
        } else {
            assert_eq!(back.as_ref(), Some(&t), "{a}");
        }
    }
}

use super::*;

fn tf(id: &str) -> ElementId {
    ElementId::TextFrame(id.to_string())
}
fn rect(id: &str) -> ElementId {
    ElementId::Rectangle(id.to_string())
}

/// Every canonical address round-trips, so a surface can hand an id
/// out and take it back.
#[test]
fn every_addressable_variant_round_trips() {
    let cases = [
        ElementId::TextFrame("u1".into()),
        ElementId::Rectangle("u2".into()),
        ElementId::Oval("u3".into()),
        ElementId::Polygon("u4".into()),
        ElementId::GraphicLine("u5".into()),
        ElementId::Group("u6".into()),
        ElementId::StoryRange {
            story_id: "Story/u1".into(),
            start: 0,
            end: 6,
            cell: None,
            paragraph: None,
        },
    ];
    for id in cases {
        let address = id.to_address().expect("addressable");
        assert_eq!(
            ElementId::parse(&address),
            Some(id.clone()),
            "{address} did not parse back"
        );
    }
}

/// Table and cell have a textual form now (ADR 131): `table:<id>`
/// and `cell:<tableId>/<row>,<col>`. Their story is the document's to
/// find, so `ElementId::parse` (which has no document) does not
/// produce them.
#[test]
fn table_addresses_have_a_textual_form() {
    let table = ElementId::Table {
        story_id: "Story/u1".into(),
        table_id: "t1".into(),
    };
    assert_eq!(table.to_address().as_deref(), Some("table:t1"));
    let cell = ElementId::TableCell {
        story_id: "Story/u1".into(),
        table_id: "t1".into(),
        row: 0,
        col: 3,
    };
    assert_eq!(cell.to_address().as_deref(), Some("cell:t1/0,3"));
    assert_eq!(ElementId::parse("cell:t1/0,3"), None);
}

/// `story:<id>@a..b` (the plan's notation) is an alias of the
/// canonical `storyRange:` form.
#[test]
fn story_alias_parses_to_the_story_range() {
    assert_eq!(
        ElementId::parse("story:Story/u1@0..6"),
        ElementId::parse("storyRange:Story/u1@0..6")
    );
}

/// Addresses that name something `ElementId` has no variant for are
/// not element ids.
#[test]
fn non_element_addresses_are_not_element_ids() {
    for s in [
        "doc",
        "page:u1",
        "layer:ub3",
        "style:paragraph/Body",
        "frame:u1",
    ] {
        assert_eq!(ElementId::parse(s), None, "{s}");
    }
}

/// The aliases parse and are never emitted.
#[test]
fn aliases_parse_to_the_canonical_variant() {
    assert_eq!(
        ElementId::parse("textframe:u1"),
        Some(ElementId::TextFrame("u1".into()))
    );
    assert_eq!(
        ElementId::parse("rect:u1"),
        Some(ElementId::Rectangle("u1".into()))
    );
    assert_eq!(
        ElementId::parse("graphicline:u1"),
        Some(ElementId::GraphicLine("u1".into()))
    );
    assert_eq!(
        ElementId::parse("storyrange:Story/u1@0..6"),
        ElementId::parse("storyRange:Story/u1@0..6")
    );
}

/// A zero-length range is a caret — the paragraph it stands in.
#[test]
fn a_caret_parses() {
    assert!(ElementId::parse("storyRange:Story/u1@0..0").is_some());
    assert!(ElementId::parse("storyRange:Story/u1@4..4").is_some());
}

/// Bad input is an answer, not a panic — this grammar reads command
/// lines and script arguments.
#[test]
fn malformed_addresses_are_none_not_panics() {
    for bad in [
        "",
        "textFrame",
        "textFrame:",
        ":u1",
        "sprocket:u1",
        "storyRange:@0..6",
        "storyRange:Story/u1@6..0",
        "storyRange:Story/u1@x..6",
        "storyRange:Story/u1",
    ] {
        assert_eq!(ElementId::parse(bad), None, "{bad:?} should not parse");
    }
}

#[test]
fn empty_by_default() {
    let s = ElementSelection::new();
    assert!(s.is_empty());
    assert_eq!(s.len(), 0);
}

#[test]
fn add_dedupes() {
    let mut s = ElementSelection::new();
    s.add(tf("a"));
    s.add(tf("a"));
    assert_eq!(s.len(), 1);
}

#[test]
fn toggle_round_trips() {
    let mut s = ElementSelection::new();
    s.toggle(tf("a"));
    assert!(s.contains(&tf("a")));
    s.toggle(tf("a"));
    assert!(!s.contains(&tf("a")));
}

#[test]
fn replace_resets() {
    let mut s = ElementSelection::new();
    s.add(tf("a"));
    s.add(tf("b"));
    s.apply_mode(&[rect("c")], SelectionMode::Replace);
    assert_eq!(s.ids, vec![rect("c")]);
}

#[test]
fn add_mode_unions() {
    let mut s = ElementSelection::new();
    s.add(tf("a"));
    s.apply_mode(&[tf("b"), tf("a")], SelectionMode::Add);
    assert_eq!(s.ids, vec![tf("a"), tf("b")]);
}

#[test]
fn toggle_mode_xor() {
    let mut s = ElementSelection::new();
    s.add(tf("a"));
    s.apply_mode(&[tf("a"), tf("b")], SelectionMode::Toggle);
    // a was present → removed; b was absent → added
    assert_eq!(s.ids, vec![tf("b")]);
}

#[test]
fn set_dedupes_input() {
    let mut s = ElementSelection::new();
    s.set(vec![tf("a"), tf("a"), tf("b")]);
    assert_eq!(s.ids, vec![tf("a"), tf("b")]);
}

#[test]
fn raw_id_unwraps_variant() {
    assert_eq!(tf("uXYZ").raw_id(), "uXYZ");
    assert_eq!(rect("uABC").raw_id(), "uABC");
    assert_eq!(ElementId::Group("g1".to_string()).raw_id(), "g1");
}

#[test]
fn variants_with_same_id_are_distinct() {
    let mut s = ElementSelection::new();
    s.add(tf("u1"));
    s.add(rect("u1"));
    assert_eq!(s.len(), 2);
    assert!(s.contains(&tf("u1")));
    assert!(s.contains(&rect("u1")));
}
