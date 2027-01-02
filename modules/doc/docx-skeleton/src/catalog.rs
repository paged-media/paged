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

//! The document's catalogue, built in Rust (doc ADR 625, slice 2): the
//! theme, the swatches and colour groups, and the paragraph and character
//! styles of the lowering, set on the skeleton's model in the order the
//! bundle's `buildStyleMutations` sends them. Each style property is the
//! field the engine's `setStyleProperty` sets (`paged-mutate`
//! `set_paragraph_style_field` / `set_character_style_field`), read the same
//! way (`""` clears a text slot, a count rounds); a property the model has no
//! field for is left out and noted. `paged-mutate` itself is not linked: it
//! would add 4.77 MiB to the doc wasm.

use std::collections::BTreeSet;

use docx_lower::ir::{Diagnostic, LoweredDoc, StyleCollection};
use paged_loss::{LossLog, LossSeverity};
use paged_model::{CharacterStyleDef, ColorEntry, ColorGroupEntry, ColorModel, ColorSpace};
use paged_model::{ParagraphStyleDef, THEME_SOURCE_OOXML};
use paged_model::{Theme, ThemeColor, ThemeFonts, THEME_SLOTS};
use paged_scene::Document;

use crate::props;

fn hex(value: &str) -> Option<String> {
    let v = value.trim().trim_start_matches('#');
    (v.len() == 6 && v.bytes().all(|b| b.is_ascii_hexdigit())).then(|| v.to_ascii_uppercase())
}

/// The theme (engine ADR 1056): the part's slots, in the engine's order,
/// both font sets, and the part itself as the unedited source.
fn theme_of(t: &dml_native::theme::ThemeWire, losses: &mut Vec<Diagnostic>) -> Theme {
    let mut colors: Vec<ThemeColor> = Vec::new();
    for c in &t.colors {
        let known = THEME_SLOTS.contains(&c.slot.as_str());
        match hex(&c.value).filter(|_| known && !colors.iter().any(|x| x.slot == c.slot)) {
            Some(value) => colors.push(ThemeColor {
                slot: c.slot.clone(),
                value,
                system: c.system.clone().filter(|s| !s.is_empty()),
            }),
            None => losses.dropped(
                "docx.theme.color",
                &format!("the theme colour {} does not read", c.slot),
            ),
        }
    }
    colors.sort_by_key(|c| {
        THEME_SLOTS
            .iter()
            .position(|s| *s == c.slot)
            .unwrap_or(THEME_SLOTS.len())
    });
    let fonts = |f: &dml_native::theme::ThemeFontsWire| {
        let face = |x: &Option<String>| x.clone().filter(|x| !x.is_empty());
        ThemeFonts {
            latin: face(&f.latin),
            east_asian: face(&f.east_asian),
            complex: face(&f.complex),
            scripts: f
                .scripts
                .iter()
                .filter(|s| !s.script.is_empty() && !s.typeface.is_empty())
                .map(|s| (s.script.clone(), s.typeface.clone()))
                .collect(),
        }
    };
    Theme {
        name: t.name.clone(),
        color_scheme_name: t.color_scheme_name.clone(),
        colors,
        font_scheme_name: t.font_scheme_name.clone(),
        major: fonts(&t.major),
        minor: fonts(&t.minor),
        source: t.source.as_ref().map(|data| paged_model::SourceBlob {
            format: THEME_SOURCE_OOXML.into(),
            data: data.clone(),
        }),
        // A source given is a file read in: not edited.
        edited: t.source.is_none(),
    }
}

/// The style property the model has no field for: a character style has no
/// language (`CharacterStyleDef`), and the engine's `setStyleProperty` refuses
/// it on both kinds of style.
const UNMODELLED: &str = "characterLanguage";

/// Apply the theme, swatches, colour groups and styles of `ir` to `document`,
/// noting in `losses` what it left out for want of a model field.
pub fn apply_catalog(
    document: &mut Document,
    ir: &LoweredDoc,
    keep: &std::collections::BTreeSet<String>,
    losses: &mut Vec<Diagnostic>,
) {
    // Engine ADR 1056 — the theme first, so the swatches that follow its
    // slots find it.
    let themed = ir.theme.is_some();
    if let Some(theme) = &ir.theme {
        document.theme = Some(theme_of(theme, losses));
    }
    for sw in &ir.swatches {
        if document.palette.colors.contains_key(&sw.id) {
            continue;
        }
        let theme_ref = sw
            .theme_ref
            .clone()
            .filter(|r| themed && THEME_SLOTS.contains(&r.slot.as_str()));
        document.palette.colors.insert(
            sw.id.clone(),
            ColorEntry {
                self_id: sw.id.clone(),
                name: Some(sw.name.clone()),
                space: ColorSpace::from_attr(&sw.space),
                value: sw.value.clone(),
                model: ColorModel::Process,
                alternate_space: None,
                alternate_value: Vec::new(),
                tint: None,
                alpha: None,
                theme_ref,
            },
        );
    }
    for g in &ir.color_groups {
        if document.palette.color_groups.contains_key(&g.id) {
            continue;
        }
        document.palette.color_groups.insert(
            g.id.clone(),
            ColorGroupEntry {
                self_id: g.id.clone(),
                name: Some(g.name.clone()),
                members: g.members.clone(),
            },
        );
    }
    // The styles the lowering invented for direct formatting are named by
    // nothing a prefilled skeleton holds, except the paragraphs that cannot
    // carry their character properties themselves (`keep`).
    let mut known: BTreeSet<&str> = BTreeSet::new();
    for style in &ir.styles {
        if crate::body::is_synthesized(&style.id) && !keep.contains(&style.id) {
            continue;
        }
        if !known.insert(style.id.as_str()) {
            continue;
        }
        let based_on = style
            .based_on
            .clone()
            .filter(|parent| known.contains(parent.as_str()));
        let mut unmodelled = |path: &str| {
            losses.note(
                "docx.property",
                LossSeverity::Info,
                &format!("{path} has no counterpart in a style"),
            );
        };
        match style.collection {
            StyleCollection::Paragraph => {
                let mut def = ParagraphStyleDef {
                    self_id: style.id.clone(),
                    name: Some(style.name.clone()),
                    based_on,
                    next_style: style.next.clone(),
                    ..ParagraphStyleDef::default()
                };
                for p in &style.props {
                    if p.path == UNMODELLED || !props::on_paragraph_style(&mut def, p) {
                        unmodelled(&p.path);
                    }
                }
                document
                    .styles
                    .paragraph_styles
                    .insert(style.id.clone(), def);
            }
            StyleCollection::Character => {
                let mut def = CharacterStyleDef {
                    self_id: style.id.clone(),
                    name: Some(style.name.clone()),
                    based_on,
                    ..CharacterStyleDef::default()
                };
                for p in &style.props {
                    if p.path == UNMODELLED || !props::on_character_style(&mut def, p) {
                        unmodelled(&p.path);
                    }
                }
                document
                    .styles
                    .character_styles
                    .insert(style.id.clone(), def);
            }
        }
    }
}
