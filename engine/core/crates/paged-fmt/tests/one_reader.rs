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

//! `one_reader!`: the same values, whatever a message is read from.
#![cfg(feature = "serde")]

use paged_fmt::one_reader::Tree;
use serde::{Deserialize, Serialize};
use serde_json::{from_slice, from_str, from_value, json, to_string, to_value, Value};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "op",
    content = "args",
    rename_all = "camelCase",
    remote = "Self"
)]
enum Step {
    Say {
        text: String,
        #[serde(default)]
        at: Option<f32>,
    },
    Place(Picture),
    Batch(Vec<Step>),
    Undo,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Picture {
    bytes: Vec<u8>,
    bounds: [f64; 4],
    page: u32,
    by: i32,
    kind: Kind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Plain,
    Named(String),
}

paged_fmt::one_reader!(Step);

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Message {
    seq: u64,
    #[serde(flatten)]
    step: Step,
}

fn picture(kind: Kind) -> Step {
    Step::Place(Picture {
        bytes: vec![0, 7, 255],
        bounds: [0.0, 1.0, 300.5, -4.0],
        page: 300,
        by: -3,
        kind,
    })
}

#[test]
fn every_format_reads_the_same() {
    let say = Step::Say {
        text: "a \"b\"".into(),
        at: Some(0.1),
    };
    let named = Kind::Named("x".into());
    let all = [
        say.clone(),
        picture(Kind::Plain),
        Step::Undo,
        Step::Batch(vec![say, Step::Batch(vec![picture(named)]), Step::Undo]),
    ];
    for step in all {
        let text = to_string(&step).unwrap();
        assert_eq!(from_str::<Step>(&text).unwrap(), step);
        assert_eq!(from_slice::<Step>(text.as_bytes()).unwrap(), step);
        assert_eq!(from_value::<Step>(to_value(&step).unwrap()).unwrap(), step);
        // Inside a message whose fields are flattened.
        let message = Message { seq: 3, step };
        let text = to_string(&message).unwrap();
        assert_eq!(from_str::<Message>(&text).unwrap(), message);
    }
}

#[test]
fn the_tag_may_come_last_and_a_field_may_be_left_out() {
    let say = |at| Step::Say {
        text: "x".into(),
        at,
    };
    let read = |text| from_str::<Step>(text).unwrap();
    assert_eq!(read(r#"{"args":{"text":"x"},"op":"say"}"#), say(None));
    assert_eq!(
        read(r#"{"op":"say","args":{"at":2,"text":"x"}}"#),
        say(Some(2.0))
    );
    assert_eq!(
        read(r#"{"op":"say","args":{"at":null,"text":"x"}}"#),
        say(None)
    );
    assert_eq!(read(r#"{"op":"undo"}"#), Step::Undo);
}

#[test]
fn a_refusal_names_what_is_wrong() {
    let no = |value: Value| from_value::<Step>(value).unwrap_err().to_string();
    assert_eq!(
        no(json!({ "op": "sing", "args": {} })),
        "unknown variant `sing`, expected one of `say`, `place`, `batch`, `undo`"
    );
    assert_eq!(
        no(json!({ "op": "say", "args": {} })),
        "missing field `text`"
    );
    assert_eq!(no(json!({ "args": {} })), "missing field `op`");
    let inner = json!({ "op": "batch", "args": [{ "op": "say", "args": { "text": 1 } }] });
    assert_eq!(no(inner), "invalid type: integer `1`, expected a string");
    let wide =
        json!({ "bytes": [256], "bounds": [0, 0, 0, 0], "page": 1, "by": 1, "kind": "plain" });
    assert_eq!(
        no(json!({ "op": "place", "args": wide })),
        "invalid value: integer `256`, expected u8"
    );
}

#[test]
fn small_whole_numbers_are_kept_as_bytes() {
    let tree = |text| from_str::<Tree>(text).unwrap();
    assert_eq!(tree("[1,2,255]"), Tree::Bytes(vec![1, 2, 255]));
    let list = |items: &[Tree<'static>]| Tree::List(items.to_vec());
    let (one, two) = (Tree::Unsigned(1), Tree::Unsigned(256));
    assert_eq!(tree("[1,256]"), list(&[one.clone(), two]));
    assert_eq!(tree("[1,-1]"), list(&[one, Tree::Signed(-1)]));
}
