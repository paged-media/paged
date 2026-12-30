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

//! The deck's theme: the gallery, the theme it shows, and what of it the
//! document no longer has (slide ADRs 713 and 719).

use base64::Engine as _;
use paged_deck::Data;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use slide_resolve::theme::{self, GalleryTheme, ThemeIr};

use crate::deck::{deck_label_op, Deck};
use crate::{failed, invalid, one, text, unknown, Answer, Args, From, Read, Step, Then, Write};

/// What a theme sets in the document: a kind of resource, its id, and the
/// slot or font (`major`, `minor`) it has from the theme.
fn references() -> impl Iterator<Item = (&'static str, String, &'static str)> {
    const SLOTS: [&str; 12] = [
        "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5",
        "accent6", "hlink", "folHlink",
    ];
    let styles = [
        ("paragraph", "ParagraphStyle/Title", "major"),
        ("paragraph", "ParagraphStyle/Body", "minor"),
        ("character", "CharacterStyle/Headings font", "major"),
        ("character", "CharacterStyle/Body font", "minor"),
    ];
    let slots = SLOTS.map(|slot| ("swatch", format!("Color/{slot}"), slot));
    let styles = styles.map(|(kind, id, role)| (kind, id.to_string(), role));
    slots.into_iter().chain(styles)
}

/// The theme state of a deck's label.
struct Themed {
    /// The theme the document shows.
    shown: Option<ThemeIr>,
    /// The deck's own.
    own: Option<ThemeIr>,
    /// What stands in for a reference that is gone.
    remap: Map<String, Value>,
}

fn themed(deck: &Deck) -> Themed {
    let label = deck.label.as_ref();
    let read = |key: &str| {
        let theme = label.and_then(|l| l.get(key));
        theme.and_then(|t| ThemeIr::deserialize(t).ok())
    };
    let remap = label.and_then(|l| l.get("theme")?.get("remap")?.as_object());
    Themed {
        shown: read("theme"),
        own: read("deckTheme"),
        remap: remap.cloned().unwrap_or_default(),
    }
}

/// The deck's own theme, the built-in ones and those read from files.
fn gallery(from: &From, themed: &Themed) -> Vec<GalleryTheme> {
    let own = themed.own.iter().map(|own| GalleryTheme {
        id: "deck".into(),
        name: "This presentation".into(),
        theme: own.clone(),
        variants: theme::variants(own),
    });
    let read = from.around.own.get("themes").cloned();
    let read = read.and_then(|t| serde_json::from_value::<Vec<GalleryTheme>>(t).ok());
    own.chain(theme::gallery())
        .chain(read.into_iter().flatten())
        .collect()
}

/// `{ gallery, current, missing }` for a panel: whole themes, and each missing
/// reference with its kind and role.
pub(crate) fn design(from: &From) -> Answer<Value> {
    let deck = from.deck()?;
    let themed = themed(&deck);
    let collection = |name: &str| Read::Collection(name.into());
    let [swatches, paragraph, character] = from.read([
        collection("swatches"),
        collection("paragraphStyles"),
        collection("characterStyles"),
    ])?;
    let missing = references().filter(|(kind, id, _)| {
        let rows = match *kind {
            "swatch" => swatches,
            "paragraph" => paragraph,
            _ => character,
        };
        let bound = themed.remap.get(id).and_then(Value::as_str).unwrap_or(id);
        let mut rows = rows.as_array().into_iter().flatten();
        !rows.any(|row| row["selfId"] == bound)
    });
    let missing = missing.map(|(kind, id, role)| json!({ "kind": kind, "id": id, "role": role }));
    let has_theme = themed.shown.is_some() || themed.own.is_some();
    let missing: Vec<Value> = if has_theme {
        missing.collect()
    } else {
        Vec::new()
    };
    let gallery = if has_theme {
        gallery(from, &themed)
    } else {
        Vec::new()
    };
    Ok(json!({
        "gallery": gallery,
        "current": themed.shown.or(themed.own),
        "missing": missing,
    }))
}

pub(crate) fn themes(from: &From) -> Answer<Value> {
    let all = design(from)?;
    let rows = all["gallery"].as_array().into_iter().flatten().map(|g| {
        let variants = g["variants"].as_array().into_iter().flatten();
        let names = variants.map(|v| v["variant"].as_str().unwrap_or_default());
        json!({ "id": g["id"], "name": g["name"], "variants": names.collect::<Vec<_>>() })
    });
    let missing = all["missing"].as_array().into_iter().flatten();
    Ok(json!({
        "themes": rows.collect::<Vec<_>>(),
        "current": all["current"]["name"],
        "variant": all["current"]["variant"],
        "missing": missing.map(|m| &m["id"]).collect::<Vec<_>>(),
    }))
}

fn apply_theme(theme: &ThemeIr) -> Write {
    let applied = Then::Value(json!({ "applied": true }));
    one("applySlideTheme", json!({ "theme": theme }), applied)
}

pub(crate) fn apply(from: &From, args: &Args) -> Answer<Write> {
    let id = text(args, "theme").ok_or_else(|| failed("name a theme (`theme`)"))?;
    let gallery = gallery(from, &themed(&from.deck()?));
    let found = gallery.iter().find(|g| g.id == id);
    let found = found.ok_or_else(|| unknown(format!("no theme {id}")))?;
    let Some(variant) = text(args, "variant") else {
        return Ok(apply_theme(&found.theme));
    };
    let mut variants = found.variants.iter();
    let variant_of = variants.find(|v| v.variant.as_deref() == Some(variant));
    let none = || unknown(format!("no variant {variant} of {id}"));
    Ok(apply_theme(variant_of.ok_or_else(none)?))
}

/// Apply the first theme of the file `data`.
pub(crate) fn apply_file(from: &From, args: &Args) -> Answer<Step> {
    let data = text(args, "data").ok_or_else(|| {
        invalid("name the theme file: its bytes are `data` (.thmx, .potx or .pptx)")
    })?;
    from.deck()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data);
    let bytes = bytes.map_err(|e| invalid(format!("data: {e}")))?;
    let themes = read_themes(&bytes).map_err(failed)?;
    Ok(match themes.first() {
        Some(first) => Step::Write(apply_theme(&first.theme)),
        None => Step::Done(json!({ "applied": false })),
    })
}

/// The themes of a `.thmx`, `.potx` or `.pptx` as gallery themes: one under
/// `themeVariants/` is a variant of the main theme before it (a `.thmx`),
/// every other a theme of its own with the derived variants.
pub fn read_themes(bytes: &[u8]) -> Result<Vec<GalleryTheme>, String> {
    let themes = pptx_import::themes_in(bytes).map_err(|e| e.to_string())?;
    let mut out: Vec<GalleryTheme> = Vec::new();
    let mut own_variants: Vec<Vec<ThemeIr>> = Vec::new();
    for t in &themes {
        let ir = ThemeIr::of(t);
        if t.part.contains("themeVariants/") {
            if let Some(v) = own_variants.last_mut() {
                let name = format!("Variant {}", v.len() + 1);
                v.push(ThemeIr {
                    variant: Some(name),
                    ..ir
                });
                continue;
            }
        }
        if out.iter().any(|g| g.theme == ir) {
            continue;
        }
        out.push(GalleryTheme {
            id: format!("file:{}", out.len() + 1),
            name: ir.name.clone(),
            variants: theme::variants(&ir),
            theme: ir.clone(),
        });
        own_variants.push(vec![ThemeIr {
            variant: Some("Original".into()),
            ..ir
        }]);
    }
    for (g, own) in out.iter_mut().zip(own_variants) {
        if own.len() > 1 {
            g.variants = own;
        }
    }
    Ok(out)
}

pub(crate) fn remap(from: &From, args: &Args) -> Answer<Step> {
    let deck = from.deck()?;
    let mut themed = themed(&deck);
    let Some(theme) = themed.shown.as_ref().or(themed.own.as_ref()) else {
        return Ok(Step::Done(json!({ "applied": false })));
    };
    let (gone, to) = (text(args, "from"), text(args, "to"));
    let (gone, to) = (gone.unwrap_or_default(), to.unwrap_or_default());
    themed.remap.insert(gone.to_string(), json!(to));
    let mut shown = json!(theme);
    shown["remap"] = Value::Object(themed.remap);
    let mut label: Data = deck.label.clone().unwrap_or_default();
    if themed.own.is_none() {
        label.insert("deckTheme".into(), json!(theme));
    }
    label.insert("theme".into(), shown);
    Ok(Step::Write(Write::new(
        vec![deck_label_op(label)],
        Then::Value(json!({ "applied": true })),
    )))
}
