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

//! The operations on what a deck shows (engine ADR 1580): its theme and the
//! text of its SmartArt diagrams.

use paged_deck::{Data, LABEL_KEY, MODULE};
use paged_model::ColorSpace;
use paged_mutate::operation::{ScriptFontSpec, ThemeColorSpec, ThemeFontsSpec, ThemeSpec};
use paged_mutate::{StyleCollection, SwatchSpec};
use paged_wire::slide_ops::{SetSmartArtText, SlideTheme};
use serde_json::{json, Value as Json};

use super::*;

/// The styles a deck's text follows its theme's faces through, and which of
/// the two it is.
const THEMED_STYLES: [(StyleCollection, &str, bool); 4] = [
    (StyleCollection::Paragraph, "ParagraphStyle/Title", true),
    (StyleCollection::Paragraph, "ParagraphStyle/Body", false),
    (
        StyleCollection::Character,
        "CharacterStyle/Headings font",
        true,
    ),
    (
        StyleCollection::Character,
        "CharacterStyle/Body font",
        false,
    ),
];

impl CanvasModel {
    // ------------------------------------------------------------- theme

    pub(super) fn apply_slide_theme(&self, theme: &SlideTheme) -> Ops {
        if !paged_deck::is_deck(&self.scene) {
            return Err("this document is not a slide deck".into());
        }
        let now = self.scene.theme.as_ref();
        let spec = theme_spec(theme, now);
        let applied = paged_model::Theme {
            colors: spec
                .colors
                .iter()
                .map(|c| paged_model::ThemeColor {
                    slot: c.slot.clone(),
                    value: c.value.trim_start_matches('#').to_uppercase(),
                    system: None,
                })
                .collect(),
            ..Default::default()
        };
        let mut label = paged_deck::document_label(&self.scene).unwrap_or_default();
        let kept = label.get("theme").cloned();
        // What stands in for a colour or a style the document no longer has.
        let stand_ins = kept.as_ref().and_then(|t| t.get("remap")).cloned();
        let stand_in = |id: &str| stand_ins.as_ref().and_then(|r| r.get(id)?.as_str());

        let mut ops = vec![Mutation::SetTheme { theme: spec }];
        let colours = &self.scene.palette.colors;
        let recolour = |id: &str, to: Option<[u8; 3]>| {
            let (entry, rgb) = (colours.get(id)?, to?.map(f32::from));
            (entry.value != rgb || entry.space != ColorSpace::Rgb).then(|| Mutation::EditSwatch {
                swatch_id: id.to_string(),
                spec: SwatchSpec {
                    space: "RGB".into(),
                    value: rgb.to_vec(),
                    model: Some("Process".into()),
                    ..paged_mutate::apply::swatch_spec_from_entry(entry)
                },
            })
        };
        let mut standing_in = Vec::new();
        for slot in paged_model::theme::THEME_SLOTS {
            if let Some(id) = stand_in(&format!("Color/{slot}")) {
                let colour = applied.color(slot).and_then(|c| c.rgb());
                ops.extend(recolour(id, colour));
                standing_in.push(id.to_string());
            }
        }
        for (id, colour) in colours {
            // One that follows its slot is recoloured by the theme.
            if colour.theme_ref.is_some() || standing_in.contains(id) {
                continue;
            }
            let follows = paged_deck::theme_colour(id);
            ops.extend(recolour(id, follows.and_then(|(_, r)| applied.resolve(&r))));
        }
        let styles = &self.scene.styles;
        for (collection, id, titles) in THEMED_STYLES {
            let id = stand_in(id).unwrap_or(id);
            let (font, follows) = match collection {
                StyleCollection::Paragraph => match styles.paragraph_styles.get(id) {
                    Some(style) => (&style.font, style.font_ref.is_some()),
                    None => continue,
                },
                _ => match styles.character_styles.get(id) {
                    Some(style) => (&style.font, style.font_ref.is_some()),
                    None => continue,
                },
            };
            let face = if titles { &theme.major } else { &theme.minor };
            if follows || face.is_empty() || font.as_ref() == Some(face) {
                continue;
            }
            ops.push(Mutation::SetStyleProperty {
                collection,
                style_id: id.to_string(),
                path: PropertyPath::CharacterFontFamily,
                value: Value::Text(face.clone()),
            });
        }

        let mut new = json!({
            "name": theme.name,
            "colors": theme.colors,
            "major": theme.major,
            "minor": theme.minor,
        });
        if let Some(variant) = &theme.variant {
            new["variant"] = json!(variant);
        }
        if let Some(stand_ins) = stand_ins {
            new["remap"] = stand_ins;
        }
        let shown = now.is_some_and(|now| {
            let colours = |t: &paged_model::Theme| -> Vec<_> {
                t.colors
                    .iter()
                    .map(|c| (c.slot.clone(), c.value.clone()))
                    .collect()
            };
            colours(now) == colours(&applied)
        });
        if ops.len() == 1 && shown && kept.as_ref() == Some(&new) {
            return Ok(Vec::new());
        }
        if !label.contains_key("deckTheme") {
            label.insert("deckTheme".into(), kept.unwrap_or_else(|| new.clone()));
        }
        label.insert("theme".into(), new);
        ops.push(Mutation::SetDocumentMetadata {
            key: LABEL_KEY.into(),
            value: paged_deck::envelope(label),
            caller: Some(MODULE.into()),
        });
        Ok(ops)
    }

    // ---------------------------------------------------------- SmartArt

    pub(super) fn set_smart_art_text(&self, s: &SetSmartArtText) -> Ops {
        let diagram = self.diagram_with(&s.item)?;
        let known = diagram.outline.iter().any(|p| p == &s.point);
        if !known {
            return Err(format!("the diagram has no point {}", s.point));
        }
        let mut ops = Vec::new();
        let mut shown = false;
        for (story, points) in &diagram.shapes {
            let Some(at) = points.iter().position(|(id, _)| id == &s.point) else {
                continue;
            };
            shown = true;
            let paragraphs = self
                .stream_paragraphs(story, None)
                .ok_or_else(|| format!("no text {story}"))?;
            let texts: Vec<String> = paragraphs
                .iter()
                .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
                .collect();
            // A shape of one point is all its text; of several, each has as
            // many paragraphs as it came with.
            let (first, count) = match points.len() {
                1 => (0, texts.len()),
                _ => {
                    let first = points[..at].iter().map(|(_, n)| n).sum::<usize>();
                    (first.min(texts.len()), points[at].1)
                }
            };
            let mut lines: Vec<String> = s.text.split('\n').map(str::to_string).collect();
            if points.len() > 1 {
                let rest = lines.split_off(count.saturating_sub(1).min(lines.len()));
                if !rest.is_empty() {
                    lines.push(rest.join(" "));
                }
                lines.resize(count, String::new());
            }
            let new = lines.join("\n");
            let old = texts[first..(first + count).min(texts.len())].join("\n");
            if old == new {
                continue;
            }
            let start: usize = texts[..first].iter().map(|t| t.len() + 1).sum();
            ops.extend(replaced(story, start as u32, &old, new));
        }
        if !shown {
            return Err(format!("no shape of the diagram shows point {}", s.point));
        }
        Ok(ops)
    }

    /// The SmartArt diagram `item` is, or is in.
    fn diagram_with(&self, item: &ElementId) -> Result<Diagram, String> {
        let none = || format!("{} is in no SmartArt diagram", item.raw_id());
        let found = self.named_slots(std::slice::from_ref(item), None)?;
        let (spread, slot) = found.first().map(|(s, r)| (*s, r[0])).ok_or_else(none)?;
        let label = |r: FrameRef| paged_deck::label(spread, paged_deck::self_id(spread, r)?);
        let mut at = Some(slot);
        for _ in 0..=spread.groups.len() {
            let Some(here) = at else { break };
            let points = label(here)
                .filter(|l| paged_deck::text(l, "frame") == Some("diagram"))
                .and_then(|l| l.get("smartart")?.get("points")?.as_array().cloned());
            let Some(points) = points else {
                at = group_around(spread, here);
                continue;
            };
            let id = |p: &Json| p.get("id")?.as_str().map(str::to_string);
            let mut shapes = Vec::new();
            let mut open = vec![here];
            while let Some(r) = open.pop() {
                match r {
                    FrameRef::Group(i) => {
                        open.extend(spread.groups[i].members.iter().rev().copied());
                    }
                    FrameRef::TextFrame(i) => {
                        let story = spread.text_frames[i].parent_story.clone();
                        shapes.extend(story.zip(label(r).as_ref().and_then(points_shown)));
                    }
                    _ => {}
                }
            }
            return Ok(Diagram {
                outline: points.iter().filter_map(id).collect(),
                shapes,
            });
        }
        Err(none())
    }
}

/// A SmartArt diagram: its points, and which of them each text shows with
/// how many paragraphs.
struct Diagram {
    outline: Vec<String>,
    shapes: Vec<(String, Vec<(String, usize)>)>,
}

fn points_shown(label: &Data) -> Option<Vec<(String, usize)>> {
    let points = label.get("dgm")?.get("points")?.as_array()?;
    let point = |p: &Json| {
        Some((
            p.get(0)?.as_str()?.to_string(),
            p.get(1)?.as_u64()? as usize,
        ))
    };
    Some(points.iter().filter_map(point).collect())
}

/// `new` in the place of `old`, which starts at caret offset `start` of
/// `story`, in the format of `old`'s first letter: it goes in behind that
/// letter before the rest goes.
fn replaced(story: &str, start: u32, old: &str, new: String) -> Vec<Mutation> {
    let delete = |start, end| Mutation::DeleteRange {
        story_id: story.to_string(),
        start,
        end,
        cell: None,
    };
    let insert = |offset, text| Mutation::InsertText {
        story_id: story.to_string(),
        offset,
        text,
        cell: None,
    };
    let end = start + old.len() as u32;
    let Some(letter) = old.chars().next() else {
        return vec![insert(start, new)];
    };
    if new.is_empty() {
        return vec![delete(start, end)];
    }
    let letter = start + letter.len_utf8() as u32;
    let added = new.len() as u32;
    let mut ops = vec![insert(letter, new)];
    if end > letter {
        ops.push(delete(letter + added, end + added));
    }
    ops.push(delete(start, letter));
    ops
}

/// `theme` as the engine's, with what it does not say (the names of its
/// schemes, a slot's system colour, the faces of other scripts) as the
/// document's theme has it.
fn theme_spec(theme: &SlideTheme, now: Option<&paged_model::Theme>) -> ThemeSpec {
    let fonts = |now: Option<&paged_model::ThemeFonts>, face: &str| ThemeFontsSpec {
        latin: Some(face.to_string())
            .filter(|f| !f.is_empty())
            .or_else(|| now?.latin.clone()),
        east_asian: now.and_then(|n| n.east_asian.clone()),
        complex: now.and_then(|n| n.complex.clone()),
        scripts: now
            .into_iter()
            .flat_map(|n| &n.scripts)
            .map(|(script, typeface)| ScriptFontSpec {
                script: script.clone(),
                typeface: typeface.clone(),
            })
            .collect(),
    };
    let system = |slot: &str, value: &str| {
        let was = now?.color(slot)?;
        was.system.clone().filter(|_| was.value == value)
    };
    ThemeSpec {
        name: theme.name.clone(),
        color_scheme_name: now.and_then(|n| n.color_scheme_name.clone()),
        colors: theme
            .colors
            .iter()
            .map(|(slot, value)| ThemeColorSpec {
                slot: slot.clone(),
                value: value.clone(),
                system: system(slot, value),
            })
            .collect(),
        font_scheme_name: now.and_then(|n| n.font_scheme_name.clone()),
        major: fonts(now.map(|n| &n.major), &theme.major),
        minor: fonts(now.map(|n| &n.minor), &theme.minor),
        source: None,
    }
}
