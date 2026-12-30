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

//! What a slide deck keeps in its document, and what can be read off it.
//!
//! A slide is a page and a layout or slide master a master spread. What
//! PowerPoint knows and a page does not is in the item's, page's or
//! document's label [`LABEL_KEY`], as the envelope `{"v":1,"data":{…}}`
//! (slide ADR 703):
//!
//! - a slide's page: `layout`, `part`, `notes`, `hidden`, `transition`,
//!   `timing`, and `section` where one starts (slide ADR 720);
//! - a layout's or slide master's page: `master` (`kind`, `part`, `type`,
//!   `preserve`; slide ADR 712);
//! - a page item: `shape`, the key all items one shape is drawn as share,
//!   and `placeholder` (`type`, `idx`);
//! - the document: `deck`, `theme`, `deckTheme`, `customShows`.

use paged_model::theme::THEME_SLOTS;
use paged_model::{FrameRef, Spread, ThemeRef};
use paged_pixel::{fnv1a_64_update, FNV1A_64_OFFSET};
use paged_scene::Document;
use serde_json::{Map, Value};

/// The key every slide label is kept under.
pub const LABEL_KEY: &str = "x-paged:media.paged.slide";
/// The module that owns [`LABEL_KEY`].
pub const MODULE: &str = "media.paged.slide";

/// The placeholders a new slide leaves out: date, footer and slide number.
pub const FOOTERS: [&str; 3] = ["dt", "ftr", "sldNum"];

/// What a label holds.
pub type Data = Map<String, Value>;

/// The data of the envelope `json`; `None` for anything else.
pub fn data(json: &str) -> Option<Data> {
    let Ok(Value::Object(mut envelope)) = serde_json::from_str(json) else {
        return None;
    };
    match envelope.remove("data")? {
        Value::Object(data) => Some(data),
        _ => None,
    }
}

/// `data` as a label, `None` when it is empty: an empty label is no label.
pub fn envelope(data: Data) -> Option<String> {
    (!data.is_empty()).then(|| ascii(&serde_json::json!({ "v": 1, "data": data }).to_string()))
}

/// JSON text with every character beyond ASCII as a `\uXXXX` escape: labels
/// travel through InDesign as XML attribute text.
pub fn ascii(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    for c in json.chars() {
        if c.is_ascii() {
            out.push(c);
            continue;
        }
        for unit in c.encode_utf16(&mut [0; 2]) {
            out.push_str(&format!("\\u{unit:04x}"));
        }
    }
    out
}

fn labelled(labels: &[(String, String)]) -> Option<Data> {
    let (_, json) = labels.iter().find(|(key, _)| key == LABEL_KEY)?;
    data(json)
}

/// The slide label of the page or page item `id` on `spread`.
pub fn label(spread: &Spread, id: &str) -> Option<Data> {
    labelled(spread.labels.get(id)?)
}

/// The slide label of the document itself.
pub fn document_label(doc: &Document) -> Option<Data> {
    labelled(&doc.designmap.labels)
}

/// Whether the document is a deck: it, or one of its pages, has a slide
/// label.
pub fn is_deck(doc: &Document) -> bool {
    document_label(doc).is_some()
        || doc.spreads.iter().any(|s| {
            let ids = s.spread.pages.iter().filter_map(|p| p.self_id.as_deref());
            ids.into_iter().any(|id| label(&s.spread, id).is_some())
        })
}

/// A text of `data`, `None` when it is empty.
pub fn text<'a>(data: &'a Data, key: &str) -> Option<&'a str> {
    data.get(key)?.as_str().filter(|text| !text.is_empty())
}

/// An id in PowerPoint's form (`{GUID}`) that is not `taken`. It is made from
/// what it is `of`, so the same edit of the same deck gives the same one.
pub fn guid(of: &[&str], taken: impl Fn(&str) -> bool) -> String {
    let hash = |seed: u64| {
        of.iter().fold(FNV1A_64_OFFSET ^ seed, |h, part| {
            fnv1a_64_update(fnv1a_64_update(h, part.as_bytes()), &[0])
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
    let mut ids = (0..).map(made);
    ids.find(|id| !taken(id)).unwrap_or_default()
}

/// The theme colour a swatch stands for, when its id is one: `Color/accent1
/// lumMod60000 lumOff40000`, or `Color/theme2:accent1` for a theme that is
/// not the deck's first.
pub fn theme_colour(swatch: &str) -> Option<(Option<&str>, ThemeRef)> {
    theme_key(swatch.strip_prefix("Color/")?)
}

/// [`theme_colour`] of an id without its `Color/`.
pub fn theme_key(key: &str) -> Option<(Option<&str>, ThemeRef)> {
    let mut words = key.split(' ').filter(|w| !w.is_empty());
    let head = words.next()?;
    let (theme, slot) = match head.split_once(':') {
        Some((theme, slot)) => (Some(theme).filter(|t| !t.is_empty()), slot),
        None => (None, head),
    };
    if !THEME_SLOTS.contains(&slot) || (theme.is_none() && head != slot) {
        return None;
    }
    let transform = |word: &str| {
        let at = word.find(|c: char| c == '-' || c.is_ascii_digit())?;
        let (name, value) = word.split_at(at);
        let named = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphabetic());
        named.then_some((name.to_string(), value.parse().ok()?))
    };
    Some((
        theme,
        ThemeRef {
            slot: slot.to_string(),
            transforms: words.map(transform).collect::<Option<_>>()?,
        },
    ))
}

/// Which of PowerPoint's placeholders something is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Role {
    /// `title`, `body`, `pic`, `dt`, …
    pub kind: String,
    /// The index that ties a slide's placeholder to its layout's.
    pub idx: Option<u64>,
}

impl Role {
    fn of(label: &Data) -> Option<Role> {
        let placeholder = label.get("placeholder")?;
        Some(Role {
            kind: placeholder.get("type")?.as_str()?.to_string(),
            idx: placeholder.get("idx").and_then(Value::as_u64),
        })
    }

    /// Whether a slide's placeholder of this role fills the layout's `other`:
    /// PowerPoint's rule, by index, else by type.
    pub fn fills(&self, other: &Role) -> bool {
        match (self.idx, other.idx) {
            (Some(mine), Some(theirs)) => mine == theirs,
            _ => self.kind == other.kind,
        }
    }

    /// Date, footer or slide number.
    pub fn is_footer(&self) -> bool {
        FOOTERS.contains(&self.kind.as_str())
    }
}

/// A placeholder and everything it is drawn as: an outline, a text frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placeholder {
    pub role: Role,
    shape: String,
    /// Its page items, back to front.
    pub items: Vec<FrameRef>,
}

/// An item's `Self`.
pub fn self_id(spread: &Spread, item: FrameRef) -> Option<&str> {
    match item {
        FrameRef::TextFrame(i) => spread.text_frames.get(i)?.self_id.as_deref(),
        FrameRef::Rectangle(i) => spread.rectangles.get(i)?.self_id.as_deref(),
        FrameRef::Oval(i) => spread.ovals.get(i)?.self_id.as_deref(),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i)?.self_id.as_deref(),
        FrameRef::Polygon(i) => spread.polygons.get(i)?.self_id.as_deref(),
        FrameRef::Instance(i) => spread.instances.get(i)?.self_id.as_deref(),
        FrameRef::Group(i) => spread.groups.get(i)?.self_id.as_deref(),
    }
}

/// The placeholders among `items`, in their order. Items with the same shape
/// key are one placeholder; those made in the editor have none, and are one
/// when their role is the same.
pub fn placeholders(spread: &Spread, items: &[FrameRef]) -> Vec<Placeholder> {
    let mut out: Vec<Placeholder> = Vec::new();
    for item in items {
        let Some(label) = self_id(spread, *item).and_then(|id| label(spread, id)) else {
            continue;
        };
        let Some(role) = Role::of(&label) else {
            continue;
        };
        let shape = text(&label, "shape").unwrap_or_default().to_string();
        let same = |p: &&mut Placeholder| match shape.is_empty() {
            true => p.shape.is_empty() && p.role == role,
            false => p.shape == shape,
        };
        match out.iter_mut().find(same) {
            Some(placeholder) => placeholder.items.push(*item),
            None => out.push(Placeholder {
                role,
                shape,
                items: vec![*item],
            }),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn role(kind: &str, idx: Option<u64>) -> Role {
        Role {
            kind: kind.into(),
            idx,
        }
    }

    #[test]
    fn a_label_is_its_envelopes_data_and_nothing_is_no_label() {
        let written = envelope(data(r#"{"v":1,"data":{"notes":"Grüße 👋"}}"#).unwrap()).unwrap();
        assert!(written.is_ascii(), "{written}");
        assert!(
            written.contains(r"Gr\u00fc\u00dfe \ud83d\udc4b"),
            "{written}"
        );
        assert_eq!(text(&data(&written).unwrap(), "notes"), Some("Grüße 👋"));
        assert_eq!(envelope(Data::new()), None);
        for other in ["", "[]", r#"{"v":1}"#, r#"{"data":[1]}"#] {
            assert_eq!(data(other), None, "{other}");
        }
    }

    #[test]
    fn a_guid_is_the_same_for_the_same_and_avoids_the_taken() {
        let first = guid(&["p1", "Intro"], |_| false);
        assert_eq!(first, guid(&["p1", "Intro"], |_| false));
        assert_eq!((first.len(), &first[15..16]), (38, "4"));
        assert_ne!(first, guid(&["p1I", "ntro"], |_| false));
        assert_ne!(first, guid(&["p1", "Intro"], |id| id == first));
    }

    #[test]
    fn a_swatchs_id_names_its_theme_colour() {
        let (theme, colour) = theme_colour("Color/accent1 lumMod60000 lumOff40000").unwrap();
        assert_eq!((theme, colour.slot.as_str()), (None, "accent1"));
        assert_eq!(
            colour.transforms,
            [("lumMod".into(), 60_000), ("lumOff".into(), 40_000)]
        );
        let (theme, colour) = theme_colour("Color/theme2:dk1").unwrap();
        assert_eq!((theme, colour.slot.as_str()), (Some("theme2"), "dk1"));
        for other in [
            "Color/R000000",
            "Color/:dk1",
            "Color/dk1 60000",
            "dk1",
            "Color/",
        ] {
            assert_eq!(theme_colour(other), None, "{other}");
        }
    }

    #[test]
    fn a_placeholder_fills_by_index_else_by_type() {
        let body = role("body", Some(1));
        assert!(role("pic", Some(1)).fills(&body));
        assert!(!role("body", Some(2)).fills(&body));
        assert!(role("body", None).fills(&body));
        assert!(role("dt", None).is_footer() && !body.is_footer());
    }

    #[test]
    fn items_of_one_shape_are_one_placeholder() {
        let mut spread = Spread::default();
        let label = |data: Value| {
            let json = json!({ "v": 1, "data": data }).to_string();
            vec![(LABEL_KEY.to_string(), json)]
        };
        let ph = json!({ "type": "body", "idx": 1 });
        for (id, data) in [
            ("a", json!({ "shape": "s#2", "placeholder": ph })),
            ("b", json!({ "shape": "s#2", "placeholder": ph })),
            ("c", json!({ "shape": "s#3", "placeholder": ph })),
            ("d", json!({ "placeholder": ph })),
            ("e", json!({ "placeholder": ph })),
            ("f", json!({ "shape": "s#4" })),
        ] {
            spread.labels.insert(id.into(), label(data));
            let bounds = paged_model::Bounds {
                top: 0.0,
                left: 0.0,
                bottom: 9.0,
                right: 9.0,
            };
            let frame = paged_model::Rectangle::new(id.to_string(), bounds);
            spread.rectangles.push(frame);
        }
        let items: Vec<FrameRef> = (0..6).map(FrameRef::Rectangle).collect();
        let found: Vec<Vec<FrameRef>> = placeholders(&spread, &items)
            .into_iter()
            .map(|p| p.items)
            .collect();
        assert_eq!(found, [&items[0..2], &items[2..3], &items[3..5]]);
    }
}
