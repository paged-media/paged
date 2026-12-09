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

//! `SetProperty` — pages, the document, text variables and layers.

use super::*;

pub(super) fn apply(
    doc: &mut Document,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let (previous, invalidation) = match (node, path) {
        // ---- ADR 132 — page margins and columns (`<MarginPreference>`).
        // A page with no margins of its own takes a fresh entry on the
        // first write; `null` (Length(None)) drops the page's entry, which
        // is also the inverse of that first write, so undo is exact.
        (
            NodeId::Page(id),
            PropertyPath::PageMarginTop
            | PropertyPath::PageMarginBottom
            | PropertyPath::PageMarginLeft
            | PropertyPath::PageMarginRight
            | PropertyPath::PageColumnCount
            | PropertyPath::PageColumnGutter,
        ) => {
            let new_val = expect_length(path, value)?;
            let margins = find_page_margins_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let hint = InvalidationHint {
                structural: true,
                ..Default::default()
            };
            let Some(new_val) = new_val else {
                // Undo puts the WHOLE entry back, field by field (the
                // first write recreates it), so a cleared page is exact.
                let inverse = match margins.remove(id.as_str()) {
                    Some(m) => Operation::Batch {
                        ops: PAGE_MARGIN_PATHS
                            .iter()
                            .map(|p| Operation::SetProperty {
                                node: node.clone(),
                                path: *p,
                                value: Value::Length(Some(page_margin_field(&m, *p))),
                            })
                            .collect(),
                    },
                    None => Operation::Batch { ops: Vec::new() },
                };
                return Ok(AppliedOperation {
                    op: Operation::SetProperty {
                        node: node.clone(),
                        path,
                        value: value.clone(),
                    },
                    inverse,
                    invalidation: hint,
                });
            };
            if matches!(path, PropertyPath::PageColumnCount)
                && (new_val < 1.0 || new_val.fract() != 0.0)
            {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("a column count is a whole number >= 1, not {new_val}"),
                });
            }
            if new_val < 0.0 {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("{new_val} is negative"),
                });
            }
            let prev = match margins.get_mut(id.as_str()) {
                Some(m) => {
                    let prev = page_margin_field(m, path);
                    set_page_margin_field(m, path, new_val);
                    Some(prev)
                }
                None => {
                    let mut m = paged_model::MarginPreference {
                        column_count: 1,
                        ..Default::default()
                    };
                    set_page_margin_field(&mut m, path, new_val);
                    margins.insert(id.clone(), m);
                    None
                }
            };
            (Value::Length(prev), hint)
        }
        // ---- ADR 132 — document setup: bleed and slug offsets.
        (
            NodeId::Document(_),
            PropertyPath::DocumentBleedTop
            | PropertyPath::DocumentBleedBottom
            | PropertyPath::DocumentBleedInsideOrLeft
            | PropertyPath::DocumentBleedOutsideOrRight
            | PropertyPath::DocumentSlugTop
            | PropertyPath::DocumentSlugBottom
            | PropertyPath::DocumentSlugInsideOrLeft
            | PropertyPath::DocumentSlugRightOrOutside,
        ) => {
            let new_val = expect_length(path, value)?.unwrap_or(0.0);
            if new_val < 0.0 {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("{new_val} is negative"),
                });
            }
            let pref = &mut doc.designmap.document_preference;
            let slot = match path {
                PropertyPath::DocumentBleedTop => &mut pref.bleed_top,
                PropertyPath::DocumentBleedBottom => &mut pref.bleed_bottom,
                PropertyPath::DocumentBleedInsideOrLeft => &mut pref.bleed_inside_or_left,
                PropertyPath::DocumentBleedOutsideOrRight => &mut pref.bleed_outside_or_right,
                PropertyPath::DocumentSlugTop => &mut pref.slug_top,
                PropertyPath::DocumentSlugBottom => &mut pref.slug_bottom,
                PropertyPath::DocumentSlugInsideOrLeft => &mut pref.slug_inside_or_left,
                _ => &mut pref.slug_right_or_outside,
            };
            let prev = std::mem::replace(slot, new_val);
            // Bleed and slug are export geometry; nothing on the page moves.
            (Value::Length(Some(prev)), InvalidationHint::default())
        }
        // ---- engine ADR 1378 — the document's page size -------------
        (
            NodeId::Document(_),
            PropertyPath::DocumentPageWidth | PropertyPath::DocumentPageHeight,
        ) => {
            let Some(new_val) = expect_length(path, value)? else {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: "a page size is a length".to_string(),
                });
            };
            if !(1.0..=15552.0).contains(&new_val) {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("{new_val} pt is not 1 to 15552 pt"),
                });
            }
            let pref = &mut doc.designmap.document_preference;
            let slot = if path == PropertyPath::DocumentPageWidth {
                &mut pref.page_width
            } else {
                &mut pref.page_height
            };
            let prev = slot.replace(new_val);
            // The size new pages take; no page moves.
            (Value::Length(prev), InvalidationHint::default())
        }
        // ---- ADR 132 — text variable definitions.
        (
            NodeId::TextVariable(id),
            PropertyPath::TextVariableName
            | PropertyPath::TextVariableType
            | PropertyPath::TextVariableContents
            | PropertyPath::TextVariableTextBefore
            | PropertyPath::TextVariableTextAfter
            | PropertyPath::TextVariableDateFormat,
        ) => {
            let new_val = expect_text(path, value)?;
            let var = doc
                .designmap
                .text_variables
                .iter_mut()
                .find(|v| v.self_id == *id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let slot = match path {
                PropertyPath::TextVariableName => &mut var.name,
                PropertyPath::TextVariableType => &mut var.variable_type,
                PropertyPath::TextVariableContents => &mut var.contents,
                PropertyPath::TextVariableTextBefore => &mut var.text_before,
                PropertyPath::TextVariableTextAfter => &mut var.text_after,
                _ => &mut var.date_format,
            };
            let prev = slot.clone().unwrap_or_default();
            *slot = (!new_val.is_empty()).then_some(new_val);
            // v71 — re-bake every instance's ResultText, so the runs (and
            // an IDML save of them) carry the value the renderer shows.
            let display = super::path_topology::text_variable_display(var);
            for run in doc
                .stories
                .iter_mut()
                .flat_map(|s| s.story.paragraphs.iter_mut())
                .flat_map(|p| p.runs.iter_mut())
                .filter(|r| r.text_variable.as_deref() == Some(id.as_str()))
            {
                run.text.clone_from(&display);
            }
            (
                Value::Text(prev),
                // Every instance re-resolves its text from the definition.
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        // ---- Track M: Layer toggles (visible / locked / printable)
        (NodeId::Layer(id), PropertyPath::LayerVisible) => {
            let new_value = expect_bool(path, value)?;
            let layer = find_layer_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = layer.visible;
            layer.visible = new_value;
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (NodeId::Layer(id), PropertyPath::LayerLocked) => {
            let new_value = expect_bool(path, value)?;
            let layer = find_layer_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = layer.locked;
            layer.locked = new_value;
            (
                Value::Bool(prev),
                // Locked is a hit-test concern only; no scene
                // geometry / layout depends on it.
                InvalidationHint::default(),
            )
        }
        (NodeId::Layer(id), PropertyPath::LayerPrintable) => {
            let new_value = expect_bool(path, value)?;
            let layer = find_layer_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = layer.printable;
            layer.printable = new_value;
            (
                Value::Bool(prev),
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        (NodeId::Layer(id), PropertyPath::LayerName) => {
            let new_value = expect_text(path, value)?;
            let layer = find_layer_mut(doc, id)
                .ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = layer.name.clone().unwrap_or_default();
            layer.name = Some(new_value);
            (
                Value::Text(prev),
                // Name is purely a label; no scene geometry depends.
                InvalidationHint::default(),
            )
        }
        // ---- Editor-ops — Page tool: page resize -----------------
        (NodeId::Page(id), PropertyPath::PageBounds) => {
            let new_bounds = expect_bounds(path, value)?;
            let page =
                find_page_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = bounds_to_array(page.bounds);
            page.bounds = bounds_from_array(new_bounds);
            (
                Value::Bounds(prev),
                // Page geometry shifts every later spread origin —
                // a structural rebuild, not a per-frame repaint.
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        // ---- Engine ADR 1011 — a page's place on the canvas -------
        (NodeId::Page(id), PropertyPath::PageCanvasOrigin) => {
            let Value::Lengths(xy) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Lengths".to_string(),
                });
            };
            let new_origin = match xy.as_slice() {
                [] => None,
                [x, y] if x.is_finite() && y.is_finite() => Some([*x, *y]),
                _ => {
                    return Err(OperationError::TypeMismatch {
                        path,
                        expected: "Lengths([x, y]) of finite pt, or []".to_string(),
                    });
                }
            };
            let page =
                find_page_mut(doc, id).ok_or_else(|| OperationError::NodeNotFound(node.clone()))?;
            let prev = page.canvas_origin;
            page.canvas_origin = new_origin;
            (
                Value::Lengths(prev.map(|p| p.to_vec()).unwrap_or_default()),
                // The page list's geometry changed (where each page sits);
                // no display list does, but the presenters read the
                // origins off the build.
                InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            )
        }
        // ---- engine ADR 1357 — overprint [Black] --------------------
        (NodeId::Document(_), PropertyPath::DocumentOverprintBlack) => {
            let Value::Bool(on) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Bool".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.overprint_black;
            let prev = slot.replace(*on) != Some(false);
            // Every page painted with [Black] repaints.
            (Value::Bool(prev), InvalidationHint::default())
        }
        // ---- engine ADR 1018 — show hidden text ---------------------
        (NodeId::Document(_), PropertyPath::DocumentShowHiddenText) => {
            let Value::Bool(show) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Bool".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.show_hidden_text;
            // Off is stored as unset, InDesign's way with defaults, so the
            // undo of a toggle restores the slot exactly.
            let prev = std::mem::replace(slot, show.then_some(true)).unwrap_or(false);
            // Every story with hidden text reflows: the whole document.
            (Value::Bool(prev), InvalidationHint::default())
        }
        // ---- engine ADR 1022 — show field codes ---------------------
        (NodeId::Document(_), PropertyPath::DocumentShowFieldCodes) => {
            let Value::Bool(show) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Bool".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.show_field_codes;
            let prev = std::mem::replace(slot, show.then_some(true)).unwrap_or(false);
            (Value::Bool(prev), InvalidationHint::default())
        }
        // ---- engine ADR 1040 — Track Changes and the markup view -----
        (NodeId::Document(_), PropertyPath::DocumentTrackChanges) => {
            let Value::Bool(on) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Bool".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.track_changes;
            let prev = std::mem::replace(slot, on.then_some(true)).unwrap_or(false);
            // Recording changes draws nothing: no reflow.
            (Value::Bool(prev), InvalidationHint::default())
        }
        (NodeId::Document(_), PropertyPath::DocumentTrackChangesAuthor) => {
            let Value::Text(author) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Text".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.track_changes_author;
            let next = (!author.is_empty()).then(|| author.clone());
            let prev = std::mem::replace(slot, next).unwrap_or_default();
            (Value::Text(prev), InvalidationHint::default())
        }
        (NodeId::Document(_), PropertyPath::DocumentMarkupView) => {
            let Value::Text(view) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Text".to_string(),
                });
            };
            // Cleared (null): the default view.
            let parsed = if view.is_empty() {
                Some(paged_model::MarkupView::All)
            } else {
                paged_model::MarkupView::parse(view)
            };
            let Some(parsed) = parsed else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "simple, all, none or original".to_string(),
                });
            };
            let slot = &mut doc.designmap.document_preference.markup_view;
            // All Markup, the default, is stored as unset.
            let next = (parsed != paged_model::MarkupView::All).then_some(parsed);
            let prev = std::mem::replace(slot, next).unwrap_or_default();
            // Every story with changes reflows: the whole document.
            (
                Value::Text(prev.as_str().to_string()),
                InvalidationHint::default(),
            )
        }
        // ---- engine ADR 1342 — the document's rulers ---------------
        (
            NodeId::Document(_),
            PropertyPath::DocumentRulerOrigin
            | PropertyPath::DocumentHorizontalUnits
            | PropertyPath::DocumentVerticalUnits,
        ) => {
            let Value::Text(given) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Text".to_string(),
                });
            };
            let allowed = if path == PropertyPath::DocumentRulerOrigin {
                paged_model::ViewPreference::ORIGINS
            } else {
                paged_model::ViewPreference::UNITS
            };
            if !given.is_empty() && !allowed.contains(&given.as_str()) {
                return Err(OperationError::InvalidValue {
                    node: node.clone(),
                    path,
                    reason: format!("{given:?} is not one of {}", allowed.join(", ")),
                });
            }
            let pref = &mut doc.designmap.view_preference;
            let slot = match path {
                PropertyPath::DocumentRulerOrigin => &mut pref.ruler_origin,
                PropertyPath::DocumentHorizontalUnits => &mut pref.horizontal_units,
                _ => &mut pref.vertical_units,
            };
            let next = (!given.is_empty()).then(|| given.clone());
            let prev = std::mem::replace(slot, next).unwrap_or_default();
            // How positions are shown: nothing on the page moves.
            (Value::Text(prev), InvalidationHint::default())
        }
        (NodeId::Document(_), PropertyPath::DocumentZeroPoint) => {
            let Value::Lengths(xy) = value else {
                return Err(OperationError::TypeMismatch {
                    path,
                    expected: "Lengths".to_string(),
                });
            };
            let next = match xy.as_slice() {
                [] => None,
                [x, y] if x.is_finite() && y.is_finite() => Some([*x, *y]),
                _ => {
                    return Err(OperationError::TypeMismatch {
                        path,
                        expected: "Lengths([x, y]) of finite pt, or []".to_string(),
                    });
                }
            };
            let prev = std::mem::replace(&mut doc.designmap.zero_point, next);
            (
                Value::Lengths(prev.map(|p| p.to_vec()).unwrap_or_default()),
                InvalidationHint::default(),
            )
        }
        // ---- R-11 — the document's global light ---------------------
        (
            NodeId::Document(_),
            PropertyPath::DocumentGlobalLightAngle | PropertyPath::DocumentGlobalLightAltitude,
        ) => {
            let new_val = expect_length(path, value)?;
            let pref = &mut doc.designmap.transparency_preference;
            let slot = if path == PropertyPath::DocumentGlobalLightAngle {
                &mut pref.global_light_angle
            } else {
                &mut pref.global_light_altitude
            };
            let prev = std::mem::replace(slot, new_val);
            // Every shadow, inner shadow and bevel that follows the light
            // repaints: the whole document.
            (Value::Length(prev), InvalidationHint::default())
        }
        // ---- L-01 — the document's footnote options (ADR 162) -------
        (
            NodeId::Document(_),
            PropertyPath::DocumentFootnoteNumberingStyle
            | PropertyPath::DocumentFootnoteStartAt
            | PropertyPath::DocumentFootnoteRestartNumbering
            | PropertyPath::DocumentFootnotePrefix
            | PropertyPath::DocumentFootnoteSuffix
            | PropertyPath::DocumentFootnoteShowPrefixSuffix
            | PropertyPath::DocumentFootnoteEnableStraddling
            | PropertyPath::DocumentFootnoteNoSplitting
            | PropertyPath::DocumentFootnoteSpaceBetween
            | PropertyPath::DocumentFootnoteSpacer
            | PropertyPath::DocumentFootnoteRuleOn
            | PropertyPath::DocumentFootnoteContinuingRuleOn,
        ) => {
            let prev = set_footnote_option(&mut doc.designmap.footnote_options, node, path, value)?;
            // Every story's notes renumber and reflow: the whole document.
            (prev, InvalidationHint::default())
        }
        _ => {
            return Err(OperationError::UnsupportedProperty {
                node: node.clone(),
                path,
            })
        }
    };
    written(node, path, value, previous, invalidation)
}

const PAGE_MARGIN_PATHS: [PropertyPath; 6] = [
    PropertyPath::PageMarginTop,
    PropertyPath::PageMarginBottom,
    PropertyPath::PageMarginLeft,
    PropertyPath::PageMarginRight,
    PropertyPath::PageColumnCount,
    PropertyPath::PageColumnGutter,
];

/// The `page_margins` side map of the spread that holds page `page_id`.
fn find_page_margins_mut<'a>(
    doc: &'a mut Document,
    page_id: &str,
) -> Option<&'a mut std::collections::HashMap<String, paged_model::MarginPreference>> {
    doc.spreads
        .iter_mut()
        .map(|s| &mut s.spread)
        .find(|s| {
            s.pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(page_id))
        })
        .map(|s| &mut s.page_margins)
}

fn page_margin_field(m: &paged_model::MarginPreference, path: PropertyPath) -> f32 {
    match path {
        PropertyPath::PageMarginTop => m.top,
        PropertyPath::PageMarginBottom => m.bottom,
        PropertyPath::PageMarginLeft => m.left,
        PropertyPath::PageMarginRight => m.right,
        PropertyPath::PageColumnCount => m.column_count as f32,
        _ => m.column_gutter,
    }
}

fn set_page_margin_field(m: &mut paged_model::MarginPreference, path: PropertyPath, v: f32) {
    match path {
        PropertyPath::PageMarginTop => m.top = v,
        PropertyPath::PageMarginBottom => m.bottom = v,
        PropertyPath::PageMarginLeft => m.left = v,
        PropertyPath::PageMarginRight => m.right = v,
        PropertyPath::PageColumnCount => m.column_count = v as u32,
        _ => m.column_gutter = v,
    }
}

/// One of the document's footnote options (ADR 162), returning the prior
/// value in the form the path takes, so the inverse round-trips. An
/// enumeration or a number InDesign cannot state is refused with the slot
/// untouched. Writing an option marks the `<FootnoteOption>` present.
fn set_footnote_option(
    fo: &mut paged_model::FootnoteOptions,
    node: &NodeId,
    path: PropertyPath,
    value: &Value,
) -> Result<Value, OperationError> {
    let refuse = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path,
        reason,
    };
    let enum_text = |allowed: &[&str]| -> Result<Option<String>, OperationError> {
        let t = expect_text(path, value)?;
        if t.is_empty() {
            return Ok(None);
        }
        if allowed.contains(&t.as_str()) {
            Ok(Some(t))
        } else {
            Err(refuse(format!("{t:?} is not one of {allowed:?}")))
        }
    };
    let text_or_none = || -> Result<Option<String>, OperationError> {
        let t = expect_text(path, value)?;
        Ok((!t.is_empty()).then_some(t))
    };
    let length = || -> Result<Option<f32>, OperationError> {
        let v = expect_length(path, value)?;
        if let Some(n) = v.filter(|n| *n < 0.0 || !n.is_finite()) {
            return Err(refuse(format!("{n} is not a length >= 0")));
        }
        Ok(v)
    };
    let text = |v: &Option<String>| Value::Text(v.clone().unwrap_or_default());
    let prev = match path {
        PropertyPath::DocumentFootnoteNumberingStyle => {
            let t = expect_text(path, value)?;
            let next = if t.is_empty() {
                None
            } else if t == "Asterisks" || paged_model::NumberingStyle::from_idml(&t).as_idml() == t
            {
                Some(t)
            } else {
                return Err(refuse(format!("{t:?} is not a footnote numbering style")));
            };
            let prev = text(&fo.numbering_style);
            fo.numbering_style = next;
            prev
        }
        PropertyPath::DocumentFootnoteStartAt => {
            let next = match expect_length(path, value)? {
                None => None,
                Some(n)
                    if n.is_finite() && n >= 1.0 && n.fract() == 0.0 && n <= u32::MAX as f32 =>
                {
                    Some(n as u32)
                }
                Some(n) => return Err(refuse(format!("{n} is not a whole number >= 1"))),
            };
            let prev = Value::Length(fo.start_at.map(|n| n as f32));
            fo.start_at = next;
            prev
        }
        PropertyPath::DocumentFootnoteRestartNumbering => {
            let next = enum_text(&[
                "DontRestart",
                "PageRestart",
                "SpreadRestart",
                "SectionRestart",
            ])?;
            let prev = text(&fo.restart_numbering);
            fo.restart_numbering = next;
            prev
        }
        PropertyPath::DocumentFootnoteShowPrefixSuffix => {
            let next = enum_text(&[
                "NoPrefixSuffix",
                "PrefixSuffixReference",
                "PrefixSuffixText",
                "PrefixSuffixBoth",
            ])?;
            let prev = text(&fo.show_prefix_suffix);
            fo.show_prefix_suffix = next;
            prev
        }
        PropertyPath::DocumentFootnotePrefix => {
            let next = text_or_none()?;
            let prev = text(&fo.prefix);
            fo.prefix = next;
            prev
        }
        PropertyPath::DocumentFootnoteSuffix => {
            let next = text_or_none()?;
            let prev = text(&fo.suffix);
            fo.suffix = next;
            prev
        }
        PropertyPath::DocumentFootnoteSpaceBetween => {
            let next = length()?;
            let prev = Value::Length(fo.space_between);
            fo.space_between = next;
            prev
        }
        PropertyPath::DocumentFootnoteSpacer => {
            let next = length()?;
            let prev = Value::Length(fo.spacer);
            fo.spacer = next;
            prev
        }
        _ => {
            // The booleans: InDesign's default is stored as "unset", so an
            // undo that writes it back restores the slot exactly.
            let new_val = expect_bool(path, value)?;
            let (slot, default) = match path {
                PropertyPath::DocumentFootnoteEnableStraddling => {
                    (&mut fo.enable_straddling, false)
                }
                PropertyPath::DocumentFootnoteNoSplitting => (&mut fo.no_splitting, false),
                PropertyPath::DocumentFootnoteRuleOn => (&mut fo.rule_on, true),
                _ => (&mut fo.continuing_rule.on, true),
            };
            let prev = slot.unwrap_or(default);
            *slot = (new_val != default).then_some(new_val);
            Value::Bool(prev)
        }
    };
    fo.present = true;
    Ok(prev)
}
