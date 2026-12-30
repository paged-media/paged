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

//! Property reads of styles, story ranges, tables, cells and anchored frames.

use super::*;

/// The type size a run takes when nothing in its cascade names one: the
/// renderer's own default (`PipelineOptions::default_point_size`), so a
/// read reports the size the text is set at (ADR 206).
fn default_point_size() -> f32 {
    PipelineOptions::default().default_point_size
}

/// The fill of text nothing in its cascade paints: the renderer sets it in
/// black, InDesign's `[No paragraph style]` fill (as `explain` says), so a
/// read reports the colour the text has (ADR 206, amendment).
fn default_text_fill() -> String {
    "Color/Black".to_string()
}

/// SDK Phase 3 — uniform-collapse helper for the StoryRange
/// snapshot. Returns `Some(common)` when all values match (every
/// run agrees, including the "all agree on None" case);
/// `None` when values diverge. The wrapping `PropertyEntry.value:
/// Option<Value>` then carries `Some(Value::Length(uniform))` /
/// `None` (mixed) at the wire boundary.
fn collapse_uniform<T: Clone + PartialEq>(values: &[T]) -> Option<T> {
    let first = values.first()?;
    if values.iter().all(|v| v == first) {
        Some(first.clone())
    } else {
        None
    }
}

/// The run-level fields both paragraph and character styles carry, in the
/// style setters' shapes (`""` / `Length(None)` / the IDML default for a
/// bool the setter cannot clear).
macro_rules! style_run_entries {
    ($d:expr) => {{
        use paged_mutate::{PropertyPath as P, Value as V};
        let d = $d;
        let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
        vec![
            (P::CharacterFontFamily, text(&d.font)),
            (P::CharacterFontStyle, text(&d.font_style)),
            (P::CharacterFontSize, V::Length(d.point_size)),
            (P::CharacterLeading, V::Length(d.leading)),
            (P::CharacterTracking, V::Length(d.tracking)),
            (P::CharacterFillColor, V::ColorRef(d.fill_color.clone())),
            (P::CharacterStrokeColor, V::ColorRef(d.stroke_color.clone())),
            (P::CharacterStrokeWeight, V::Length(d.stroke_weight)),
            (P::CharacterCase, text(&d.capitalization)),
            (P::CharacterPosition, text(&d.position)),
            (P::CharacterBaselineShift, V::Length(d.baseline_shift)),
            (P::CharacterUnderline, V::Bool(d.underline.unwrap_or(false))),
            (
                P::CharacterStrikethru,
                V::Bool(d.strikethru.unwrap_or(false)),
            ),
            (
                P::CharacterLigatures,
                V::Bool(d.ligatures_on.unwrap_or(true)),
            ),
            (P::CharacterKerningMethod, text(&d.kerning_method)),
        ]
    }};
}

fn into_entries(
    pairs: Vec<(paged_mutate::PropertyPath, paged_mutate::Value)>,
) -> Vec<crate::channel::PropertyEntry> {
    pairs
        .into_iter()
        .map(|(path, value)| crate::channel::PropertyEntry {
            path,
            value: Some(value),
        })
        .collect()
}

/// Engine ADR 1018 — the five character additions of one level as the
/// setters read them back: a flag unset is `""`, a colour unset `None`,
/// the underline kind its name (`""` unset).
fn decoration_values(
    d: &paged_model::CharacterDecorations,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 5] {
    use paged_mutate::{PropertyPath as P, Value as V};
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    [
        (
            P::CharacterHighlightColor,
            V::ColorRef(d.highlight_color.clone()),
        ),
        (P::CharacterHidden, flag(d.hidden)),
        (
            P::CharacterUnderlineType,
            V::Text(
                d.underline_kind
                    .map(|k| k.as_name().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::CharacterUnderlineColor,
            V::ColorRef(d.underline_color.clone()),
        ),
        (
            P::CharacterDoubleStrikethrough,
            flag(d.double_strikethrough),
        ),
    ]
}

/// Engine ADR 1051 — a level's script slots and direction as the setters
/// read them back (`""` / `None` unset).
fn script_values(
    s: &paged_model::ScriptProperties,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 8] {
    use paged_mutate::{PropertyPath as P, Value as V};
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
    [
        (
            P::CharacterDirection,
            V::Text(s.direction.map(|d| d.as_name()).unwrap_or("").to_string()),
        ),
        (P::CharacterEastAsianFont, text(&s.east_asian_font)),
        (P::CharacterComplexFont, text(&s.complex_font)),
        (P::CharacterComplexFontSize, V::Length(s.complex_point_size)),
        (P::CharacterComplexBold, flag(s.complex_bold)),
        (P::CharacterComplexItalic, flag(s.complex_italic)),
        (P::CharacterComplexScript, flag(s.complex)),
        (
            P::CharacterFontHint,
            V::Text(s.hint.map(|h| h.as_name()).unwrap_or("").to_string()),
        ),
    ]
}

/// Engine ADR 1051 — a paragraph's base direction, read back.
fn direction_value(
    d: Option<paged_model::ParagraphDirection>,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 1] {
    [(
        paged_mutate::PropertyPath::ParagraphDirection,
        paged_mutate::Value::Text(d.map(|d| d.as_name()).unwrap_or("").to_string()),
    )]
}

/// Engine ADR 1018 — a level's shading and border paths, read back.
fn shading_border_values(
    s: &paged_model::ParagraphShading,
    b: &paged_model::ParagraphBorder,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 6] {
    use paged_mutate::{PropertyPath as P, Value as V};
    let flag = |o: Option<bool>| o.map(V::Bool).unwrap_or(V::Text(String::new()));
    [
        (P::ParagraphShadingOn, flag(s.on)),
        (P::ParagraphShadingColor, V::ColorRef(s.color.clone())),
        (P::ParagraphShadingTint, V::Length(s.tint)),
        (P::ParagraphBorderOn, flag(b.on)),
        (P::ParagraphBorderColor, V::ColorRef(b.color.clone())),
        (P::ParagraphBorderWeight, V::Length(b.weight)),
    ]
}

/// One entry per path of `values` (each level's array), collapsed: `None`
/// when the levels disagree.
fn collapsed_entries<const N: usize>(
    values: &[[(paged_mutate::PropertyPath, paged_mutate::Value); N]],
    paths: [(paged_mutate::PropertyPath, paged_mutate::Value); N],
) -> Vec<crate::channel::PropertyEntry> {
    paths
        .iter()
        .enumerate()
        .map(|(i, (path, _))| crate::channel::PropertyEntry {
            path: *path,
            value: collapse_uniform(&values.iter().map(|v| v[i].1.clone()).collect::<Vec<_>>()),
        })
        .collect()
}

fn character_style_entries(
    d: &paged_model::CharacterStyleDef,
) -> Vec<crate::channel::PropertyEntry> {
    let mut pairs = style_run_entries!(d);
    pairs.push((
        paged_mutate::PropertyPath::CharacterNoBreak,
        paged_mutate::Value::Bool(d.no_break.unwrap_or(false)),
    ));
    pairs.extend(decoration_values(&d.decorations));
    pairs.extend(script_values(&d.script));
    into_entries(pairs)
}

/// Every path `set_paragraph_style_field` accepts, read off the definition.
/// `style_properties_cover_every_settable_style_path` (tests/it/style_properties.rs)
/// fails when the setter learns a path this list does not read.
fn paragraph_style_entries(
    d: &paged_model::ParagraphStyleDef,
) -> Vec<crate::channel::PropertyEntry> {
    use paged_mutate::{PropertyPath as P, Value as V};
    let text = |o: &Option<String>| V::Text(o.clone().unwrap_or_default());
    let count = |o: Option<u32>| V::Length(o.map(|n| n as f32));
    let span = &d.span_columns;
    let mut pairs = style_run_entries!(d);
    pairs.extend(decoration_values(&d.decorations));
    pairs.extend(shading_border_values(&d.shading, &d.border));
    pairs.extend(script_values(&d.script));
    pairs.extend(direction_value(d.direction));
    pairs.extend([
        (
            P::ParagraphJustification,
            V::Text(
                d.justification
                    .map(|j| j.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphSpaceBefore, V::Length(d.space_before)),
        (P::ParagraphSpaceAfter, V::Length(d.space_after)),
        (P::ParagraphFirstLineIndent, V::Length(d.first_line_indent)),
        (P::ParagraphLeftIndent, V::Length(d.left_indent)),
        (P::ParagraphRightIndent, V::Length(d.right_indent)),
        (P::ParagraphStyleNextStyle, text(&d.next_style)),
        (P::ParagraphStylePdfExportTag, text(&d.pdf_export_tag)),
        (
            P::ParagraphHyphenation,
            V::Bool(d.hyphenation.unwrap_or(true)),
        ),
        (P::ParagraphHyphenationZone, V::Length(d.hyphenation_zone)),
        (
            P::ParagraphComposer,
            V::Text(
                d.composer
                    .as_ref()
                    .map(|c| c.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphKeepLinesTogether,
            V::Bool(d.keep_lines_together.unwrap_or(false)),
        ),
        (
            P::ParagraphKeepAllLinesTogether,
            V::Bool(d.keep_all_lines_together.unwrap_or(false)),
        ),
        (P::ParagraphKeepFirstLines, count(d.keep_first_lines)),
        (P::ParagraphKeepLastLines, count(d.keep_last_lines)),
        (P::ParagraphKeepWithNext, count(d.keep_with_next)),
        (
            P::ParagraphStartParagraph,
            V::Text(
                d.start_paragraph
                    .map(|sp| sp.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphSpanColumnType,
            V::Text(
                span.column_type
                    .map(|t| t.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (
            P::ParagraphSpanSplitColumnCount,
            V::Text(span.count.map(|c| c.as_idml()).unwrap_or_default()),
        ),
        (
            P::ParagraphSpanColumnMinSpaceBefore,
            V::Length(span.min_space_before),
        ),
        (
            P::ParagraphSpanColumnMinSpaceAfter,
            V::Length(span.min_space_after),
        ),
        (
            P::ParagraphSplitColumnInsideGutter,
            V::Length(span.inside_gutter),
        ),
        (
            P::ParagraphSplitColumnOutsideGutter,
            V::Length(span.outside_gutter),
        ),
        (P::ParagraphListType, text(&d.bullets_list_type)),
        (
            P::ParagraphBulletCharacter,
            V::Text(
                d.bullet_character
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphNumberingFormat, text(&d.numbering_format)),
        (
            P::ParagraphAppliedNumberingList,
            text(&d.applied_numbering_list),
        ),
        (P::ParagraphBulletsTextAfter, text(&d.bullets_text_after)),
        (
            P::ParagraphNumberingExpression,
            text(&d.numbering_expression),
        ),
        (
            P::ParagraphNumberingStartAt,
            V::Length(d.numbering_start_at.map(|n| n as f32)),
        ),
        (
            P::ParagraphNumberingContinue,
            d.numbering_continue
                .map(V::Bool)
                .unwrap_or(V::Text(String::new())),
        ),
        (
            P::ParagraphBulletsCharacterStyle,
            text(&d.bullets_character_style),
        ),
        (
            P::ParagraphNumberingCharacterStyle,
            text(&d.bullets_and_numbering_digits_character_style),
        ),
        (
            P::ParagraphTabStops,
            V::TabStops(
                d.tab_list
                    .iter()
                    .map(paged_mutate::operation::TabStopSpec::from_parse)
                    .collect(),
            ),
        ),
    ]);
    pairs.extend(line_setting_entries(&d.line_setting));
    pairs.extend(list_level_entries(&d.list_level));
    into_entries(pairs)
}

/// The list-level paths (ADR 158), read off a paragraph's or a paragraph
/// style's own [`paged_model::ListLevel`]: the level as `Length(None)` and
/// the restart flag as `Text("")` when the level does not say.
fn list_level_entries(
    ll: &paged_model::ListLevel,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 2] {
    use paged_mutate::{PropertyPath as P, Value as V};
    [
        (
            P::ParagraphNumberingLevel,
            V::Length(ll.level.map(|n| n as f32)),
        ),
        (
            P::ParagraphNumberingApplyRestartPolicy,
            ll.apply_restart
                .map(V::Bool)
                .unwrap_or(V::Text(String::new())),
        ),
    ]
}

/// The line-setting paths (ADR 153), read off a paragraph's or a
/// paragraph style's own [`paged_model::LineSetting`]: lengths as
/// `Length(None)` and enums as `""` when the level does not say.
fn line_setting_entries(
    ls: &paged_model::LineSetting,
) -> [(paged_mutate::PropertyPath, paged_mutate::Value); 4] {
    use paged_mutate::{PropertyPath as P, Value as V};
    [
        (P::ParagraphAutoLeading, V::Length(ls.auto_leading)),
        (
            P::ParagraphSingleWordJustification,
            V::Text(
                ls.single_word
                    .map(|w| w.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
        (P::ParagraphLastLineIndent, V::Length(ls.last_line_indent)),
        (
            P::ParagraphBalanceRaggedLines,
            V::Text(
                ls.balance
                    .map(|b| b.as_idml().to_string())
                    .unwrap_or_default(),
            ),
        ),
    ]
}

impl CanvasModel {
    /// Inspector P1 — typed property snapshot for the named element.
    /// Returns `None` when the id doesn't resolve. Frame-level
    /// properties: bounds, item_transform, fill, stroke, stroke
    /// weight, opacity. SDK Phase 3 — character properties when
    /// `id` is `ElementId::StoryRange`: walks the story's
    /// `CharacterRun`s within `[start, end)`, collapses uniform
    /// values, emits `None` for "mixed" so the binding renderer
    /// can show an em-dash placeholder.
    /// W1.16 — read entries for an anchored frame's
    /// `AnchoredObjectSetting`. Anchored frames live on a story's
    /// `CharacterRun.anchored_frames` (recursing into anchored Group
    /// children), addressed by their own `Self` id. Returns `None` when
    /// no anchored frame carries the requested id (so `element_properties`
    /// can fall through to the spread page-item lookup). The ten entries
    /// mirror the W1.16 mutation surface; `None`-valued Option fields read
    /// back as the clear sentinel (empty `Text`), matching the apply arm.
    pub(super) fn anchored_frame_properties(
        &self,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::ElementProperties> {
        use crate::channel::{ElementProperties, PropertyEntry};
        use paged_model::{AnchoredFrame, AnchoredObjectSetting};
        use paged_mutate::{PropertyPath, Value};

        let raw = id.raw_id();

        fn find<'a>(frames: &'a [AnchoredFrame], raw: &str) -> Option<&'a AnchoredFrame> {
            for frame in frames {
                if frame.self_id.as_deref() == Some(raw) {
                    return Some(frame);
                }
                if let Some(found) = find(&frame.children, raw) {
                    return Some(found);
                }
            }
            None
        }

        let frame = self.scene.stories.iter().find_map(|parsed| {
            parsed
                .story
                .paragraphs
                .iter()
                .find_map(|p| find(&p.anchored_frames, raw))
        })?;

        // Read against the materialised-or-default setting so the
        // inspector always shows every row (an anchored frame with no
        // `<AnchoredObjectSetting>` reads the IDML defaults).
        let default = AnchoredObjectSetting::default();
        let s = frame.setting.as_ref().unwrap_or(&default);
        let text = |v: &Option<String>| Value::Text(v.clone().unwrap_or_default());
        let mut entries = vec![
            // IDML's default position is inline (engine ADR 1348).
            PropertyEntry {
                path: PropertyPath::AnchoredPosition,
                value: Some(Value::Text(
                    s.anchored_position
                        .clone()
                        .unwrap_or_else(|| "InlinePosition".into()),
                )),
            },
            PropertyEntry {
                path: PropertyPath::AnchorPoint,
                value: Some(text(&s.anchor_point)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredXOffset,
                value: Some(Value::Length(Some(s.anchor_x_offset))),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredYOffset,
                value: Some(Value::Length(Some(s.anchor_y_offset))),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredHorizontalReference,
                value: Some(text(&s.horizontal_reference_point)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredVerticalReference,
                value: Some(text(&s.vertical_reference_point)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredHorizontalAlignment,
                value: Some(text(&s.horizontal_alignment)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredVerticalAlignment,
                value: Some(text(&s.vertical_alignment)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredSpineRelative,
                value: Some(Value::Bool(s.spine_relative)),
            },
            PropertyEntry {
                path: PropertyPath::AnchoredLockPosition,
                value: Some(Value::Bool(s.lock_position)),
            },
        ];
        // Engine ADR 1532 — what it shows, in words.
        entries.push(PropertyEntry {
            path: PropertyPath::ItemAltText,
            value: Some(text(&frame.alt_text)),
        });
        // Engine ADR 1045 (amendment 2026-11-02) — a picture frame lists
        // its image placement, the path a crop is set through.
        if frame.image_link.is_some() || frame.image_bytes.is_some() {
            entries.push(PropertyEntry {
                path: PropertyPath::ImageContentTransform,
                value: Some(Value::Transform(frame.image_item_transform)),
            });
            // Engine ADR 1037 (amendment 2026-11-11) — and its filter stack,
            // which the Picture panel edits as on a free frame.
            entries.push(PropertyEntry {
                path: PropertyPath::FrameImageAdjustments,
                value: Some(Value::ImageAdjustments(frame.image_adjustments.clone())),
            });
        }
        // Engine ADR 1096 — a Word shape's outline (its own box) and its
        // live preset, its handles and its adjust values.
        if !frame.anchors.is_empty() {
            entries.push(frame_path_entry(
                &frame.anchors,
                &frame.subpath_starts,
                &frame.subpath_open,
                false,
            ));
        }
        if frame.preset.is_some() {
            let live = frame.preset.as_ref().filter(|p| {
                paged_preset_geom::model::anchors_are(p, &frame.anchors, &frame.subpath_starts)
            });
            let (preset, adjusts) = preset_reads(live);
            entries.push(PropertyEntry {
                path: PropertyPath::FrameShapePreset,
                value: Some(Value::Text(preset)),
            });
            entries.push(PropertyEntry {
                path: PropertyPath::FrameShapePresetAdjust,
                value: Some(Value::Text(adjusts)),
            });
        }
        // Engine ADR 1093 (amendment 3) — its Office line ends; ADR 1096
        // (amendment 1) — its own box, which `frameBounds` resizes.
        if !frame.anchors.is_empty() {
            entries.push(PropertyEntry {
                path: PropertyPath::FrameStrokeStartOfficeHead,
                value: Some(Value::Text(office_head_text(frame.start_office_head))),
            });
            entries.push(PropertyEntry {
                path: PropertyPath::FrameStrokeEndOfficeHead,
                value: Some(Value::Text(office_head_text(frame.end_office_head))),
            });
            if let Some(b) = frame.bounds {
                entries.push(PropertyEntry {
                    path: PropertyPath::FrameBounds,
                    value: Some(Value::Bounds([b.top, b.left, b.bottom, b.right])),
                });
            }
        }
        Some(ElementProperties {
            id: id.clone(),
            kind: id.kind_label().to_string(),
            name: frame.self_id.clone(),
            entries,
        })
    }

    /// v65 — every property a style definition can be SET through
    /// `SetStyleProperty`, read back in the shapes that setter accepts, so a
    /// style editor can show a value and write it back unchanged. The values
    /// are the style's OWN (`""` / `Length(None)` when it inherits through
    /// `BasedOn`), not the resolved cascade: that is what the setter writes.
    ///
    /// Paragraph and character styles carry entries; object, cell and table
    /// styles have no settable path yet and answer with none. `None` when
    /// the style does not exist.
    pub fn style_properties(
        &self,
        collection: paged_mutate::StyleCollection,
        style_id: &str,
    ) -> Option<crate::channel::StyleProperties> {
        use paged_mutate::StyleCollection as C;
        let styles = &self.scene.styles;
        let (name, based_on, entries) = match collection {
            C::Paragraph => {
                let d = styles.paragraph_styles.get(style_id)?;
                (
                    d.name.clone(),
                    d.based_on.clone(),
                    paragraph_style_entries(d),
                )
            }
            C::Character => {
                let d = styles.character_styles.get(style_id)?;
                (
                    d.name.clone(),
                    d.based_on.clone(),
                    character_style_entries(d),
                )
            }
            C::Object => {
                let d = styles.object_styles.get(style_id)?;
                // ADR 132 — the definition's settable fields, read through
                // the same table `Mutation::Set` writes them by.
                (
                    d.name.clone(),
                    d.based_on.clone(),
                    self.definition_entries(paged_wire::StyleFamily::Object, style_id),
                )
            }
            C::Cell => {
                let d = styles.cell_styles.get(style_id)?;
                // ADR 132 — the definition's settable fields, read through
                // the same table `Mutation::Set` writes them by.
                (
                    d.name.clone(),
                    d.based_on.clone(),
                    self.definition_entries(paged_wire::StyleFamily::Cell, style_id),
                )
            }
            C::Table => {
                let d = styles.table_styles.get(style_id)?;
                // ADR 132 — the definition's settable fields, read through
                // the same table `Mutation::Set` writes them by.
                (
                    d.name.clone(),
                    d.based_on.clone(),
                    self.definition_entries(paged_wire::StyleFamily::Table, style_id),
                )
            }
        };
        Some(crate::channel::StyleProperties {
            collection,
            style_id: style_id.to_string(),
            name,
            based_on,
            entries,
        })
    }

    /// [`Self::element_properties`] as a READ of one value answers it
    /// (`RequestGet`, `paged.get`): a story range reports the EFFECTIVE
    /// values its text is set with (ADR 206), where the snapshot reports
    /// what the range itself sets. Every other element reads the same.
    pub fn element_read_properties(
        &self,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::ElementProperties> {
        if let crate::element_selection::ElementId::StoryRange {
            story_id,
            start,
            end,
            cell,
            paragraph,
        } = id
        {
            return self.story_range_properties(
                story_id,
                cell.as_ref(),
                *start,
                *end,
                *paragraph,
                id,
                true,
            );
        }
        self.element_properties(id)
    }

    /// SDK Phase 3 — `(StoryRange, Character*)` snapshot. Walks the
    /// story's runs that intersect `[start, end)`, collects the
    /// EFFECTIVE per-run value for each character path (and per
    /// paragraph for each paragraph path), and collapses:
    ///
    /// - All runs share the same value → `PropertyEntry.value =
    ///   Some(Value::Length(uniform))` (or `Some(Value::ColorRef(uniform))`).
    /// - Runs disagree → `PropertyEntry.value = None` (the catalog
    ///   renderer shows "—").
    ///
    /// ADR 206: `effective` (a read: `RequestGet`, `paged.get`) collects
    /// the value the text is set with — the run's own attribute over its
    /// character style, nested style and paragraph style chain
    /// (`resolved_run_attrs`), the paragraph's own over its style chain
    /// (`resolved_paragraph_attrs`) — so mixed means "set two ways"; a
    /// path the cascade still leaves unset keeps its unset spelling (an
    /// Auto leading is `Length(None)`, an unset string `""`); the type size
    /// and the fill fall back to the renderer's defaults (12 pt, black).
    /// Not `effective` (the `RequestElementProperties` snapshot) collects
    /// what the range itself sets: `None` / `""` where it inherits.
    pub(super) fn story_range_properties(
        &self,
        story_id: &str,
        cell: Option<&paged_wire::TextCellAddr>,
        start: u32,
        end: u32,
        paragraph: Option<u32>,
        id: &crate::element_selection::ElementId,
        effective: bool,
    ) -> Option<crate::channel::ElementProperties> {
        use crate::channel::{ElementProperties, PropertyEntry};
        use paged_mutate::{PropertyPath, Value};

        let story_idx = self
            .scene
            .stories
            .iter()
            .position(|s| s.self_id == story_id)?;
        let story = &self.scene.stories[story_idx].story;
        // Engine ADR 1098 — a cell's own text reads its own paragraphs.
        let paragraphs: &[paged_model::Paragraph] = match cell {
            None => &story.paragraphs,
            Some(c) => {
                paged_model::cell_paragraphs_in(&story.paragraphs, &c.table_id, c.col, c.row)?
            }
        };

        // Collect per-run + per-paragraph values for each path the
        // apply layer covers today. Character paths walk per-run;
        // paragraph paths walk per-paragraph (each paragraph that
        // intersects [start, end) contributes one value).
        let mut font_sizes: Vec<Option<f32>> = Vec::new();
        let mut leadings: Vec<Option<f32>> = Vec::new();
        let mut trackings: Vec<Option<f32>> = Vec::new();
        let mut fill_colors: Vec<Option<String>> = Vec::new();
        // Engine ADR 1397 — the text's fill tint.
        let mut fill_tints: Vec<Option<f32>> = Vec::new();
        let mut stroke_colors: Vec<Option<String>> = Vec::new();
        let mut stroke_weights: Vec<Option<f32>> = Vec::new();
        let mut applied_character_styles: Vec<String> = Vec::new();
        // W0.1 — character formatting read-side. One bucket per
        // mutable run field so the toolbar can populate its current
        // state (and show "mixed" via collapse_uniform) before
        // writing. String-valued fields collapse on the raw IDML
        // attribute string; Option<bool> fields collapse on the
        // `Some(_)` value (None ⇒ inherit, surfaced as no override).
        let mut font_families: Vec<Option<String>> = Vec::new();
        let mut font_styles: Vec<Option<String>> = Vec::new();
        let mut kerning_methods: Vec<Option<String>> = Vec::new();
        let mut capitalizations: Vec<Option<String>> = Vec::new();
        let mut positions: Vec<Option<String>> = Vec::new();
        let mut languages: Vec<Option<String>> = Vec::new();
        let mut otf_features: Vec<Option<String>> = Vec::new();
        let mut baseline_shifts: Vec<Option<f32>> = Vec::new();
        let mut horizontal_scales: Vec<Option<f32>> = Vec::new();
        let mut vertical_scales: Vec<Option<f32>> = Vec::new();
        let mut skews: Vec<Option<f32>> = Vec::new();
        let mut underlines: Vec<Option<bool>> = Vec::new();
        let mut strikethrus: Vec<Option<bool>> = Vec::new();
        let mut no_breaks: Vec<Option<bool>> = Vec::new();
        // Engine ADR 1018.
        let mut decorations = Vec::new();
        let mut shadings = Vec::new();
        // Engine ADR 1051.
        let mut scripts = Vec::new();
        let mut controls = Vec::new();
        let mut directions = Vec::new();
        let mut ligatures: Vec<Option<bool>> = Vec::new();
        let mut space_before: Vec<Option<f32>> = Vec::new();
        let mut space_after: Vec<Option<f32>> = Vec::new();
        let mut first_line_indent: Vec<Option<f32>> = Vec::new();
        let mut applied_paragraph_styles: Vec<String> = Vec::new();
        let mut justifications: Vec<String> = Vec::new();
        // W0.2 — paragraph formatting read-side. One bucket per
        // mutable paragraph field so the toolbar can populate its
        // current state (and show "mixed" via collapse_uniform)
        // before writing. Drop-cap counts collapse on the raw `u32`;
        // bool fields collapse on the `Some(_)` value (None ⇒ inherit).
        let mut left_indent: Vec<Option<f32>> = Vec::new();
        let mut right_indent: Vec<Option<f32>> = Vec::new();
        let mut drop_cap_characters: Vec<u32> = Vec::new();
        let mut drop_cap_lines: Vec<u32> = Vec::new();
        let mut hyphenations: Vec<Option<bool>> = Vec::new();
        // R1 — written and never read before: the zone, the applied
        // numbering list (paragraph) and the applied conditions (run).
        let mut hyphenation_zones: Vec<Option<f32>> = Vec::new();
        let mut applied_numbering_lists: Vec<Option<String>> = Vec::new();
        let mut applied_conditions: Vec<String> = Vec::new();
        let mut keep_lines_together: Vec<Option<bool>> = Vec::new();
        let mut keep_with_next: Vec<Option<u32>> = Vec::new();
        let mut keep_all_lines_together: Vec<Option<bool>> = Vec::new();
        let mut keep_first_lines: Vec<Option<u32>> = Vec::new();
        let mut keep_last_lines: Vec<Option<u32>> = Vec::new();
        let mut start_paragraphs: Vec<Option<paged_model::StartParagraph>> = Vec::new();
        let mut span_columns: Vec<paged_model::SpanColumns> = Vec::new();
        let mut line_settings: Vec<paged_model::LineSetting> = Vec::new();
        let mut list_levels: Vec<paged_model::ListLevel> = Vec::new();
        let mut list_types: Vec<Option<String>> = Vec::new();
        let mut bullet_characters: Vec<Option<u32>> = Vec::new();
        let mut numbering_formats: Vec<Option<String>> = Vec::new();
        let mut bullets_text_afters: Vec<Option<String>> = Vec::new();
        let mut numbering_expressions: Vec<Option<String>> = Vec::new();
        let mut numbering_start_ats: Vec<Option<i32>> = Vec::new();
        let mut numbering_continues: Vec<Option<bool>> = Vec::new();
        let mut bullets_character_styles: Vec<Option<String>> = Vec::new();
        let mut numbering_character_styles: Vec<Option<String>> = Vec::new();
        let mut composers: Vec<Option<paged_model::Composer>> = Vec::new();
        let mut rule_aboves: Vec<paged_model::ParagraphRule> = Vec::new();
        let mut rule_belows: Vec<paged_model::ParagraphRule> = Vec::new();
        let mut tab_lists: Vec<Vec<paged_model::TabStop>> = Vec::new();

        // A caret (start == end) reads what a write at it would change:
        // the paragraph the mutation layer's caret rule names, and the
        // character before it (the first one at a paragraph's start), as
        // InDesign shows the insertion point's attributes.
        // A caret that names its paragraph reads that one (engine ADR 1098,
        // amendment).
        let named = paragraph
            .filter(|&p| start == end && (p as usize) < paragraphs.len())
            .map(|p| p as usize);
        let spans: Vec<(u32, u32)> = paragraphs
            .iter()
            .scan(0u32, |at, p| {
                let start = *at;
                let count = |r: &paged_model::CharacterRun| r.text.chars().count() as u32;
                *at += p.runs.iter().map(count).sum::<u32>();
                Some((start, *at))
            })
            .collect();
        let caret_paras: Option<Vec<usize>> = (start == end).then(|| match named {
            Some(p) => vec![p],
            None => paged_mutate::apply::caret_paragraphs(paragraphs, &spans, start),
        });
        let (char_start, char_end) = match &caret_paras {
            None => (start, end),
            // The first character of a paragraph the caret begins.
            Some(targets)
                if targets
                    .iter()
                    .any(|&p| spans[p].0 == start && spans[p].1 > start) =>
            {
                (start, start + 1)
            }
            Some(_) => (start.saturating_sub(1), start.max(1)),
        };

        let mut char_offset: u32 = 0;
        for (para_idx, para) in paragraphs.iter().enumerate() {
            let para_chars: u32 = para
                .runs
                .iter()
                .map(|r| r.text.chars().count() as u32)
                .sum();
            let para_start = char_offset;
            let para_end = char_offset + para_chars;

            // Paragraph intersects iff (para_end > start AND
            // para_start < end). Collect paragraph-level values for
            // every intersecting paragraph.
            let in_range = match &caret_paras {
                Some(targets) => targets.contains(&para_idx),
                None => para_end > start && para_start < end,
            };
            if in_range {
                // ADR 206 — a read takes the paragraph's own attribute
                // over its style's based-on chain, as the composer lays
                // the paragraph out; the snapshot its own attribute only.
                let rp = if effective {
                    self.scene.resolved_paragraph_attrs(para)
                } else {
                    paged_scene::ResolvedParagraphAttrs::from_paragraph(para)
                };
                space_before.push(rp.space_before);
                shadings.push(shading_border_values(&rp.shading, &rp.border));
                directions.push(direction_value(rp.direction));
                space_after.push(rp.space_after);
                first_line_indent.push(rp.first_line_indent);
                applied_paragraph_styles.push(para.paragraph_style.clone().unwrap_or_default());
                justifications.push(
                    rp.justification
                        .map(|j| j.as_idml().to_string())
                        .unwrap_or_default(),
                );
                // W0.2 — paragraph formatting.
                left_indent.push(rp.left_indent);
                right_indent.push(rp.right_indent);
                drop_cap_characters.push(para.drop_cap_characters);
                drop_cap_lines.push(para.drop_cap_lines);
                hyphenations.push(rp.hyphenation);
                hyphenation_zones.push(rp.hyphenation_zone);
                applied_numbering_lists.push(rp.applied_numbering_list.clone());
                keep_lines_together.push(rp.keep_lines_together);
                keep_with_next.push(rp.keep_with_next);
                keep_all_lines_together.push(rp.keep_all_lines_together);
                keep_first_lines.push(rp.keep_first_lines);
                keep_last_lines.push(rp.keep_last_lines);
                start_paragraphs.push(rp.start_paragraph);
                span_columns.push(rp.span_columns);
                line_settings.push(rp.line_setting);
                list_levels.push(rp.list_level);
                list_types.push(rp.bullets_list_type.clone());
                bullet_characters.push(rp.bullet_character);
                numbering_formats.push(rp.numbering_format.clone());
                bullets_text_afters.push(rp.bullets_text_after.clone());
                numbering_expressions.push(rp.numbering_expression.clone());
                numbering_start_ats.push(rp.numbering_start_at);
                numbering_continues.push(rp.numbering_continue);
                bullets_character_styles.push(rp.bullets_character_style.clone());
                numbering_character_styles
                    .push(rp.bullets_and_numbering_digits_character_style.clone());
                composers.push(rp.composer.clone());
                rule_aboves.push(rp.rule_above.clone());
                rule_belows.push(rp.rule_below.clone());
                tab_lists.push(rp.tab_list.clone());
            }

            // Character-level walk: per run inside the paragraph.
            for run in &para.runs {
                let run_len = run.text.chars().count() as u32;
                let run_start = char_offset;
                let run_end = char_offset + run_len;
                char_offset = run_end;
                if run_end <= char_start || run_start >= char_end {
                    continue;
                }
                // ADR 206 — a read takes the run's own attribute over its
                // character style, nested style and paragraph style chain
                // (the cascade the composer sets it with); the snapshot
                // its own attribute only.
                let rr = if effective {
                    self.scene.resolved_run_attrs(para, run)
                } else {
                    paged_scene::ResolvedRunAttrs::from_run(run)
                };
                font_sizes.push(if effective {
                    Some(rr.point_size.unwrap_or_else(default_point_size))
                } else {
                    rr.point_size
                });
                leadings.push(rr.leading);
                trackings.push(rr.tracking);
                fill_colors.push(if effective {
                    Some(rr.fill_color.clone().unwrap_or_else(default_text_fill))
                } else {
                    rr.fill_color.clone()
                });
                fill_tints.push(rr.fill_tint);
                stroke_colors.push(rr.stroke_color.clone());
                stroke_weights.push(rr.stroke_weight);
                applied_character_styles.push(run.character_style.clone().unwrap_or_default());
                font_families.push(rr.font.clone());
                font_styles.push(rr.font_style.clone());
                kerning_methods.push(rr.kerning_method.clone());
                capitalizations.push(rr.capitalization.clone());
                positions.push(rr.position.clone());
                languages.push(rr.applied_language.clone());
                // Engine ADR 134 (amendment 2026-12-21) — the tags of
                // the discrete features, the run's own or the cascade's
                // as above, then the tags the model cannot hold.
                otf_features.push(Some(paged_model::otf_tags::tags(
                    &paged_model::otf_tags::OtfSettings {
                        ligatures: rr.ligatures_on,
                        otf: rr.otf.clone(),
                    },
                    run.otf_features.as_deref(),
                )));
                baseline_shifts.push(rr.baseline_shift);
                horizontal_scales.push(rr.horizontal_scale);
                vertical_scales.push(rr.vertical_scale);
                skews.push(rr.skew);
                underlines.push(rr.underline);
                strikethrus.push(rr.strikethru);
                no_breaks.push(rr.no_break);
                decorations.push(decoration_values(&rr.decorations));
                scripts.push(script_values(&rr.script));
                // Engine ADR 1052 — the run's own control, as its JSON.
                controls.push([(
                    paged_mutate::PropertyPath::CharacterContentControl,
                    paged_mutate::Value::Text(
                        run.control
                            .as_ref()
                            .and_then(|c| serde_json::to_string(c).ok())
                            .unwrap_or_default(),
                    ),
                )]);
                ligatures.push(rr.ligatures_on);
                applied_conditions.push(run.applied_conditions.join(" "));
            }
        }

        if font_sizes.is_empty() && space_before.is_empty() {
            // No runs and no paragraphs intersect — well-formed but
            // empty address. Return empty entries so the UI shows
            // the (empty) StoryRange panel rather than treating the
            // address as "not found".
            return Some(ElementProperties {
                id: id.clone(),
                kind: "StoryRange".to_string(),
                name: None,
                entries: Vec::new(),
            });
        }

        let entries = vec![
            PropertyEntry {
                path: PropertyPath::CharacterFontSize,
                value: collapse_uniform(&font_sizes).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterLeading,
                value: collapse_uniform(&leadings).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterTracking,
                value: collapse_uniform(&trackings).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterFillColor,
                value: collapse_uniform(&fill_colors).map(Value::ColorRef),
            },
            // Engine ADR 1398 — the text's stroke.
            PropertyEntry {
                path: PropertyPath::CharacterStrokeColor,
                value: collapse_uniform(&stroke_colors).map(Value::ColorRef),
            },
            PropertyEntry {
                path: PropertyPath::CharacterStrokeWeight,
                value: collapse_uniform(&stroke_weights).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterFillTint,
                value: collapse_uniform(&fill_tints).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSpaceBefore,
                value: collapse_uniform(&space_before).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSpaceAfter,
                value: collapse_uniform(&space_after).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphFirstLineIndent,
                value: collapse_uniform(&first_line_indent).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::AppliedParagraphStyle,
                value: collapse_uniform(&applied_paragraph_styles).map(Value::Text),
            },
            PropertyEntry {
                path: PropertyPath::AppliedCharacterStyle,
                value: collapse_uniform(&applied_character_styles).map(Value::Text),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphJustification,
                value: collapse_uniform(&justifications).map(Value::Text),
            },
            // W0.1 — character formatting. String fields surface the
            // raw IDML attribute (empty string ⇒ no override, matching
            // the apply-side empty-clears convention); bool fields
            // surface `Some(_)` collapsed (None ⇒ inherit ⇒ false).
            PropertyEntry {
                path: PropertyPath::CharacterFontFamily,
                value: collapse_uniform(&font_families).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterFontStyle,
                value: collapse_uniform(&font_styles).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterKerningMethod,
                value: collapse_uniform(&kerning_methods)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterCase,
                value: collapse_uniform(&capitalizations)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterPosition,
                value: collapse_uniform(&positions).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterLanguage,
                value: collapse_uniform(&languages).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterOtfFeatures,
                value: collapse_uniform(&otf_features).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::CharacterBaselineShift,
                value: collapse_uniform(&baseline_shifts).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterHorizontalScale,
                value: collapse_uniform(&horizontal_scales).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterVerticalScale,
                value: collapse_uniform(&vertical_scales).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterSkew,
                value: collapse_uniform(&skews).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::CharacterUnderline,
                value: collapse_uniform(&underlines).map(|o| Value::Bool(o.unwrap_or(false))),
            },
            PropertyEntry {
                path: PropertyPath::CharacterStrikethru,
                value: collapse_uniform(&strikethrus).map(|o| Value::Bool(o.unwrap_or(false))),
            },
            PropertyEntry {
                path: PropertyPath::CharacterNoBreak,
                value: collapse_uniform(&no_breaks).map(|o| Value::Bool(o.unwrap_or(false))),
            },
            // Ligatures default ON per OpenType / InDesign (unlike
            // underline / strikethru, which default OFF); a run with no
            // explicit `Ligatures` attribute reads `true` (punch-list).
            PropertyEntry {
                path: PropertyPath::CharacterLigatures,
                value: collapse_uniform(&ligatures).map(|o| Value::Bool(o.unwrap_or(true))),
            },
            // W0.2 — paragraph formatting. Length fields surface the
            // `Option<f32>` collapsed; drop-cap counts surface as
            // integer-Length; bool fields surface `Some(_)` collapsed
            // (None ⇒ inherit ⇒ the field's IDML default); string
            // fields surface the raw IDML attribute (empty ⇒ no
            // override). Rule structs / the tab list surface as their
            // whole-struct / whole-list wire forms.
            PropertyEntry {
                path: PropertyPath::ParagraphLeftIndent,
                value: collapse_uniform(&left_indent).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphRightIndent,
                value: collapse_uniform(&right_indent).map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphDropCapCharacters,
                value: collapse_uniform(&drop_cap_characters)
                    .map(|n| Value::Length(Some(n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphDropCapLines,
                value: collapse_uniform(&drop_cap_lines).map(|n| Value::Length(Some(n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphHyphenation,
                value: collapse_uniform(&hyphenations).map(|o| Value::Bool(o.unwrap_or(true))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphHyphenationZone,
                value: collapse_uniform(&hyphenation_zones).map(Value::Length),
            },
            // The list ref the setter stores ("" ⇒ the style's).
            PropertyEntry {
                path: PropertyPath::ParagraphAppliedNumberingList,
                value: collapse_uniform(&applied_numbering_lists)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            // PN-100 — the conditions applied to the range, in the
            // setter's spelling: `<Condition>` ids separated by spaces,
            // "" for none; runs that disagree read mixed.
            PropertyEntry {
                path: PropertyPath::AppliedConditions,
                value: collapse_uniform(&applied_conditions).map(Value::Text),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphKeepLinesTogether,
                value: collapse_uniform(&keep_lines_together)
                    .map(|o| Value::Bool(o.unwrap_or(false))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphKeepWithNext,
                value: collapse_uniform(&keep_with_next)
                    .map(|o| Value::Length(o.map(|n| n as f32))),
            },
            // ADR 028 — keep options + break-before. Counts surface the
            // raw `Option<u32>` (None ⇒ inherit); the start rule surfaces
            // its IDML string (empty ⇒ no override).
            PropertyEntry {
                path: PropertyPath::ParagraphKeepAllLinesTogether,
                value: collapse_uniform(&keep_all_lines_together)
                    .map(|o| Value::Bool(o.unwrap_or(false))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphKeepFirstLines,
                value: collapse_uniform(&keep_first_lines)
                    .map(|o| Value::Length(o.map(|n| n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphKeepLastLines,
                value: collapse_uniform(&keep_last_lines)
                    .map(|o| Value::Length(o.map(|n| n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphStartParagraph,
                value: collapse_uniform(&start_paragraphs)
                    .map(|o| Value::Text(o.map(|sp| sp.as_idml().to_string()).unwrap_or_default())),
            },
            // Span / split columns: the type and count surface their IDML
            // strings (empty ⇒ no override), the four lengths their raw
            // `Option<f32>` (None ⇒ inherit).
            PropertyEntry {
                path: PropertyPath::ParagraphSpanColumnType,
                value: collapse_uniform(
                    &span_columns
                        .iter()
                        .map(|s| s.column_type)
                        .collect::<Vec<_>>(),
                )
                .map(|o| Value::Text(o.map(|t| t.as_idml().to_string()).unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSpanSplitColumnCount,
                value: collapse_uniform(&span_columns.iter().map(|s| s.count).collect::<Vec<_>>())
                    .map(|o| Value::Text(o.map(|c| c.as_idml()).unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSpanColumnMinSpaceBefore,
                value: collapse_uniform(
                    &span_columns
                        .iter()
                        .map(|s| s.min_space_before)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSpanColumnMinSpaceAfter,
                value: collapse_uniform(
                    &span_columns
                        .iter()
                        .map(|s| s.min_space_after)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSplitColumnInsideGutter,
                value: collapse_uniform(
                    &span_columns
                        .iter()
                        .map(|s| s.inside_gutter)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSplitColumnOutsideGutter,
                value: collapse_uniform(
                    &span_columns
                        .iter()
                        .map(|s| s.outside_gutter)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphListType,
                value: collapse_uniform(&list_types).map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphBulletCharacter,
                value: collapse_uniform(&bullet_characters).map(|o| {
                    Value::Text(
                        o.and_then(char::from_u32)
                            .map(|c| c.to_string())
                            .unwrap_or_default(),
                    )
                }),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingFormat,
                value: collapse_uniform(&numbering_formats)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            // List-marker overrides: text and style refs surface their
            // stored string (empty ⇒ no override), the start its count
            // (None ⇒ inherit), continue its bool or "" when unset — the
            // same shapes the setter takes, so a readback can be replayed.
            PropertyEntry {
                path: PropertyPath::ParagraphBulletsTextAfter,
                value: collapse_uniform(&bullets_text_afters)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingExpression,
                value: collapse_uniform(&numbering_expressions)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingStartAt,
                value: collapse_uniform(&numbering_start_ats)
                    .map(|o| Value::Length(o.map(|n| n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingContinue,
                value: collapse_uniform(&numbering_continues)
                    .map(|o| o.map(Value::Bool).unwrap_or(Value::Text(String::new()))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphBulletsCharacterStyle,
                value: collapse_uniform(&bullets_character_styles)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingCharacterStyle,
                value: collapse_uniform(&numbering_character_styles)
                    .map(|o| Value::Text(o.unwrap_or_default())),
            },
            // The IDML string, "" when the paragraph inherits — the shapes
            // the setter accepts.
            PropertyEntry {
                path: PropertyPath::ParagraphComposer,
                value: collapse_uniform(&composers)
                    .map(|o| Value::Text(o.map(|c| c.as_idml().to_string()).unwrap_or_default())),
            },
            // ADR 153 — the line setting, read off each paragraph's own
            // fields (lengths `None` / enums `""` ⇒ inherit).
            PropertyEntry {
                path: PropertyPath::ParagraphAutoLeading,
                value: collapse_uniform(
                    &line_settings
                        .iter()
                        .map(|l| l.auto_leading)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphSingleWordJustification,
                value: collapse_uniform(
                    &line_settings
                        .iter()
                        .map(|l| l.single_word)
                        .collect::<Vec<_>>(),
                )
                .map(|o| Value::Text(o.map(|w| w.as_idml().to_string()).unwrap_or_default())),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphLastLineIndent,
                value: collapse_uniform(
                    &line_settings
                        .iter()
                        .map(|l| l.last_line_indent)
                        .collect::<Vec<_>>(),
                )
                .map(Value::Length),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphBalanceRaggedLines,
                value: collapse_uniform(
                    &line_settings.iter().map(|l| l.balance).collect::<Vec<_>>(),
                )
                .map(|o| Value::Text(o.map(|b| b.as_idml().to_string()).unwrap_or_default())),
            },
            // ADR 158 — the list level, read off each paragraph's own
            // fields (`Length(None)` / `Text("")` ⇒ inherit).
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingLevel,
                value: collapse_uniform(&list_levels.iter().map(|l| l.level).collect::<Vec<_>>())
                    .map(|o| Value::Length(o.map(|n| n as f32))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphNumberingApplyRestartPolicy,
                value: collapse_uniform(
                    &list_levels
                        .iter()
                        .map(|l| l.apply_restart)
                        .collect::<Vec<_>>(),
                )
                .map(|o| o.map(Value::Bool).unwrap_or(Value::Text(String::new()))),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphRuleAbove,
                value: collapse_uniform(&rule_aboves).map(|r| {
                    Value::ParagraphRule(Some(
                        paged_mutate::operation::ParagraphRuleSpec::from_parse(&r),
                    ))
                }),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphRuleBelow,
                value: collapse_uniform(&rule_belows).map(|r| {
                    Value::ParagraphRule(Some(
                        paged_mutate::operation::ParagraphRuleSpec::from_parse(&r),
                    ))
                }),
            },
            PropertyEntry {
                path: PropertyPath::ParagraphTabStops,
                value: collapse_uniform(&tab_lists).map(|stops| {
                    Value::TabStops(
                        stops
                            .iter()
                            .map(paged_mutate::operation::TabStopSpec::from_parse)
                            .collect(),
                    )
                }),
            },
        ];
        // Engine ADR 1018 — Word's additions, per run and per paragraph.
        let mut entries = entries;
        entries.extend(collapsed_entries(
            &decorations,
            decoration_values(&Default::default()),
        ));
        entries.extend(collapsed_entries(
            &shadings,
            shading_border_values(&Default::default(), &Default::default()),
        ));
        // Engine ADR 1051 — script slots per run, the direction per paragraph.
        entries.extend(collapsed_entries(
            &scripts,
            script_values(&Default::default()),
        ));
        entries.extend(collapsed_entries(&directions, direction_value(None)));
        entries.extend(collapsed_entries(
            &controls,
            [(
                paged_mutate::PropertyPath::CharacterContentControl,
                paged_mutate::Value::Text(String::new()),
            )],
        ));

        Some(ElementProperties {
            id: id.clone(),
            kind: "StoryRange".to_string(),
            name: None,
            entries,
        })
    }

    /// W3.A1 — locate a `<Table>` by `(story_id, table_id)` for the
    /// inspector read-side. Returns the host paragraph's table ref.
    fn find_table_read(&self, story_id: &str, table_id: &str) -> Option<&paged_model::Table> {
        let story = self.scene.stories.iter().find(|s| s.self_id == story_id)?;
        paged_model::table_in(&story.story.paragraphs, table_id)
    }

    /// W3.A1 — table-scoped property snapshot (the `AppliedTableStyle`
    /// entry). Mirrors `story_range_properties`'s return shape.
    pub(super) fn table_properties(
        &self,
        story_id: &str,
        table_id: &str,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::ElementProperties> {
        use crate::channel::{ElementProperties, PropertyEntry};
        use paged_mutate::{PropertyPath, Value};

        let table = self.find_table_read(story_id, table_id)?;
        // Aftercare-A — total physical rows = header + body + footer
        // (the three IDML `*RowCount` attributes). Read-only, carried
        // as the integer-as-`Length` convention drop-cap counts use.
        let row_count = table.header_row_count + table.body_row_count + table.footer_row_count;
        let entries = vec![
            PropertyEntry {
                path: PropertyPath::AppliedTableStyle,
                value: Some(Value::Text(
                    table.applied_table_style.clone().unwrap_or_default(),
                )),
            },
            PropertyEntry {
                path: PropertyPath::TableRowCount,
                value: Some(Value::Length(Some(row_count as f32))),
            },
            PropertyEntry {
                path: PropertyPath::TableColumnCount,
                value: Some(Value::Length(Some(table.column_count as f32))),
            },
            // v0.71.13 — the header and footer bands inside that total.
            PropertyEntry {
                path: PropertyPath::TableHeaderRowCount,
                value: Some(Value::Length(Some(table.header_row_count as f32))),
            },
            PropertyEntry {
                path: PropertyPath::TableFooterRowCount,
                value: Some(Value::Length(Some(table.footer_row_count as f32))),
            },
        ];
        Some(ElementProperties {
            id: id.clone(),
            kind: "Table".to_string(),
            name: None,
            entries,
        })
    }

    /// W3.A1 — cell-scoped property snapshot (fill / insets / vertical
    /// justify / applied cell style). Backs the Cell panel's read so it
    /// can populate before a `SetElementProperty` write.
    pub(super) fn cell_properties(
        &self,
        story_id: &str,
        table_id: &str,
        row: u32,
        col: u32,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::ElementProperties> {
        use crate::channel::{ElementProperties, PropertyEntry};
        use paged_mutate::{PropertyPath, Value};

        let table = self.find_table_read(story_id, table_id)?;
        let cell = table.cell_at(col, row)?;
        let row_def = table.rows.get(row as usize);
        let entries = vec![
            PropertyEntry {
                path: PropertyPath::CellFillColor,
                value: Some(Value::ColorRef(cell.fill_color.clone())),
            },
            PropertyEntry {
                path: PropertyPath::CellFillTint,
                value: Some(Value::Length(cell.fill_tint)),
            },
            PropertyEntry {
                path: PropertyPath::CellInsetTop,
                value: Some(Value::Length(Some(cell.text_top_inset))),
            },
            PropertyEntry {
                path: PropertyPath::CellInsetLeft,
                value: Some(Value::Length(Some(cell.text_left_inset))),
            },
            PropertyEntry {
                path: PropertyPath::CellInsetBottom,
                value: Some(Value::Length(Some(cell.text_bottom_inset))),
            },
            PropertyEntry {
                path: PropertyPath::CellInsetRight,
                value: Some(Value::Length(Some(cell.text_right_inset))),
            },
            PropertyEntry {
                path: PropertyPath::CellVerticalJustification,
                value: Some(Value::Text(
                    cell.vertical_justification.clone().unwrap_or_default(),
                )),
            },
            PropertyEntry {
                path: PropertyPath::AppliedCellStyle,
                value: Some(Value::Text(
                    cell.applied_cell_style.clone().unwrap_or_default(),
                )),
            },
            // W1.11b — per-cell edge strokes (colour / weight / tint per
            // edge). Colour reads back as a `ColorRef`, weight + tint as
            // `Length`; an absent inline override reports `None` (the
            // value falls through to the cell-style cascade at render).
            PropertyEntry {
                path: PropertyPath::CellTopEdgeStrokeColor,
                value: Some(Value::ColorRef(cell.top_edge_stroke_color.clone())),
            },
            PropertyEntry {
                path: PropertyPath::CellTopEdgeStrokeWeight,
                value: Some(Value::Length(cell.top_edge_stroke_weight)),
            },
            PropertyEntry {
                path: PropertyPath::CellTopEdgeStrokeTint,
                value: Some(Value::Length(cell.top_edge_stroke_tint)),
            },
            PropertyEntry {
                path: PropertyPath::CellBottomEdgeStrokeColor,
                value: Some(Value::ColorRef(cell.bottom_edge_stroke_color.clone())),
            },
            PropertyEntry {
                path: PropertyPath::CellBottomEdgeStrokeWeight,
                value: Some(Value::Length(cell.bottom_edge_stroke_weight)),
            },
            PropertyEntry {
                path: PropertyPath::CellBottomEdgeStrokeTint,
                value: Some(Value::Length(cell.bottom_edge_stroke_tint)),
            },
            PropertyEntry {
                path: PropertyPath::CellLeftEdgeStrokeColor,
                value: Some(Value::ColorRef(cell.left_edge_stroke_color.clone())),
            },
            PropertyEntry {
                path: PropertyPath::CellLeftEdgeStrokeWeight,
                value: Some(Value::Length(cell.left_edge_stroke_weight)),
            },
            PropertyEntry {
                path: PropertyPath::CellLeftEdgeStrokeTint,
                value: Some(Value::Length(cell.left_edge_stroke_tint)),
            },
            PropertyEntry {
                path: PropertyPath::CellRightEdgeStrokeColor,
                value: Some(Value::ColorRef(cell.right_edge_stroke_color.clone())),
            },
            PropertyEntry {
                path: PropertyPath::CellRightEdgeStrokeWeight,
                value: Some(Value::Length(cell.right_edge_stroke_weight)),
            },
            PropertyEntry {
                path: PropertyPath::CellRightEdgeStrokeTint,
                value: Some(Value::Length(cell.right_edge_stroke_tint)),
            },
            // ADR 175 — the cell's row: where it starts, and whether it
            // keeps with the next.
            PropertyEntry {
                path: PropertyPath::RowStartRow,
                value: Some(Value::Text(
                    row_def
                        .and_then(|r| r.start_row)
                        .unwrap_or_default()
                        .as_idml()
                        .to_string(),
                )),
            },
            PropertyEntry {
                path: PropertyPath::RowKeepWithNext,
                value: Some(Value::Bool(
                    row_def.and_then(|r| r.keep_with_next_row).unwrap_or(false),
                )),
            },
        ];
        Some(ElementProperties {
            id: id.clone(),
            kind: "TableCell".to_string(),
            name: None,
            entries,
        })
    }
}
