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

use super::*;
use paged_scene::Document;

use crate::error::OperationError;
use crate::invert::invert_batch;
use crate::operation::{
    AppliedOperation, ColorGroupSpec, GradientSpec, GradientStopSpec, GroupSpec, InvalidationHint,
    NodeId, NumberingListSpec, Operation, PropertyPath, StopColorSpec, StyleCollection, SwatchSpec,
    Value,
};

// ---------------------------------------------------------------------------
// Track M — structural layer ops
// ---------------------------------------------------------------------------

pub(super) fn apply_move_layer(
    doc: &mut Document,
    layer_id: &str,
    new_index: usize,
) -> Result<AppliedOperation, OperationError> {
    let layers = &mut doc.designmap.layers;
    let original_index = layers
        .iter()
        .position(|l| l.self_id == layer_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Layer(layer_id.to_string())))?;
    let clamped = new_index.min(layers.len().saturating_sub(1));
    if clamped == original_index {
        // No-op move still records as a forward op so the undo log
        // keeps its index in sync with caller expectations.
    } else {
        let layer = layers.remove(original_index);
        layers.insert(clamped, layer);
    }
    let inverse = Operation::MoveLayer {
        layer_id: layer_id.to_string(),
        new_index: original_index,
    };
    Ok(AppliedOperation {
        op: Operation::MoveLayer {
            layer_id: layer_id.to_string(),
            new_index: clamped,
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_insert_layer(
    doc: &mut Document,
    position: usize,
    name: &str,
    requested_self_id: Option<&str>,
    restore: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    // Read before anything changes, so a payload that does not parse
    // inserts nothing.
    let restore: Option<LayerRestore> = match restore {
        Some(json) => Some(serde_json::from_str(json).map_err(|e| {
            OperationError::InvalidDocumentMetadata {
                reason: format!("insertLayer: not a layer restore: {e}"),
            }
        })?),
        None => None,
    };
    let layers = &mut doc.designmap.layers;
    let clamped = position.min(layers.len());
    let self_id = match requested_self_id {
        Some(s) => {
            if layers.iter().any(|l| l.self_id == s) {
                return Err(OperationError::DuplicateNodeId { id: s.to_string() });
            }
            s.to_string()
        }
        None => {
            // Deterministic self-id derived from a counter —
            // `Layer/u<n>` where `n` is the smallest non-colliding
            // integer. Real-world IDMLs use IDs like `u1fe`, but for
            // in-editor authored layers the simple monotone pattern
            // is sufficient + readable.
            let mut n = layers.len();
            let mut id = format!("Layer/u{n}");
            while layers.iter().any(|l| l.self_id == id) {
                n += 1;
                id = format!("Layer/u{n}");
            }
            id
        }
    };
    layers.insert(
        clamped,
        paged_model::Layer {
            self_id: self_id.clone(),
            name: Some(name.to_string()),
            visible: true,
            locked: false,
            printable: true,
            // Editor-inserted layers are top-level peers; nested
            // layer-group authoring isn't a mutation op yet.
            parent_id: restore.as_ref().and_then(|r| r.parent_id.clone()),
        },
    );
    if let Some(r) = &restore {
        r.put_back(doc, &self_id);
    }
    let inverse = Operation::RemoveLayer {
        layer_id: self_id.clone(),
    };
    Ok(AppliedOperation {
        op: Operation::InsertLayer {
            position: clamped,
            name: name.to_string(),
            self_id: Some(self_id),
            restore: restore.as_ref().and_then(|r| serde_json::to_string(r).ok()),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// What the inverse of a `RemoveLayer` needs beyond the ops that exist:
/// the state no property path writes. It rides the inverse's
/// `InsertLayer.restore` as JSON.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
struct LayerRestore {
    /// The removed layer's own parent.
    #[serde(default)]
    parent_id: Option<String>,
    /// The layers that were its children (moved up to `parent_id` by the
    /// removal).
    #[serde(default)]
    children: Vec<String>,
    /// The items without a `Self` id that sat on it: no `SetProperty` can
    /// name one, so each is found again by where it is.
    #[serde(default)]
    unnamed: Vec<UnnamedItem>,
}

/// An item with no `Self` id, by its place: the spread (an index into the
/// document's spreads, or a master's key), the item list, and its index
/// there. Valid for the scene the removal left, which is the one its
/// inverse runs on.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct UnnamedItem {
    #[serde(default)]
    spread: Option<usize>,
    #[serde(default)]
    master: Option<String>,
    kind: ItemList,
    index: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
enum ItemList {
    TextFrames,
    Rectangles,
    Ovals,
    GraphicLines,
    Polygons,
    Instances,
}

impl LayerRestore {
    /// Put the child layers back under `layer_id` and the unnamed items
    /// back onto it. An entry that no longer fits (a child that is gone,
    /// an index past the list, an item that has an id or a layer by now)
    /// is skipped: nothing else is touched for it.
    fn put_back(&self, doc: &mut Document, layer_id: &str) {
        for layer in doc.designmap.layers.iter_mut() {
            if layer.self_id != layer_id && self.children.contains(&layer.self_id) {
                layer.parent_id = Some(layer_id.to_string());
            }
        }
        for item in &self.unnamed {
            let spread = match (&item.master, item.spread) {
                (Some(key), _) => doc.master_spreads.get_mut(key).map(|m| &mut m.spread),
                (None, Some(i)) => doc.spreads.get_mut(i).map(|p| &mut p.spread),
                (None, None) => None,
            };
            let Some(spread) = spread else { continue };
            macro_rules! put {
                ($items:expr) => {
                    if let Some(found) = $items.get_mut(item.index) {
                        if found.self_id.is_none() && found.item_layer.is_none() {
                            found.item_layer = Some(layer_id.to_string());
                        }
                    }
                };
            }
            match item.kind {
                ItemList::TextFrames => put!(spread.text_frames),
                ItemList::Rectangles => put!(spread.rectangles),
                ItemList::Ovals => put!(spread.ovals),
                ItemList::GraphicLines => put!(spread.graphic_lines),
                ItemList::Polygons => put!(spread.polygons),
                ItemList::Instances => put!(spread.instances),
            }
        }
    }
}

/// Clear `ItemLayer` on every item of `spread` that sits on `layer_id`,
/// returning the items it cleared: those with a `Self` id by their node,
/// those without by their list and index (an item no op can name still
/// loses the reference, and the inverse finds it again by its place).
fn clear_item_layer(
    spread: &mut paged_model::Spread,
    layer_id: &str,
) -> (Vec<NodeId>, Vec<(ItemList, usize)>) {
    let mut cleared = Vec::new();
    let mut unnamed = Vec::new();
    macro_rules! clear {
        ($items:expr, $node:path, $list:expr) => {
            for (index, item) in $items.iter_mut().enumerate() {
                if item.item_layer.as_deref() != Some(layer_id) {
                    continue;
                }
                item.item_layer = None;
                match &item.self_id {
                    Some(id) => cleared.push($node(id.clone())),
                    None => unnamed.push(($list, index)),
                }
            }
        };
    }
    clear!(spread.text_frames, NodeId::TextFrame, ItemList::TextFrames);
    clear!(spread.rectangles, NodeId::Rectangle, ItemList::Rectangles);
    clear!(spread.ovals, NodeId::Oval, ItemList::Ovals);
    clear!(
        spread.graphic_lines,
        NodeId::GraphicLine,
        ItemList::GraphicLines
    );
    clear!(spread.polygons, NodeId::Polygon, ItemList::Polygons);
    clear!(spread.instances, NodeId::Instance, ItemList::Instances);
    (cleared, unnamed)
}

/// `RemoveLayer`. The layer's record goes and its items STAY, with their
/// `ItemLayer` cleared: an item that names no layer is a state the model
/// holds (it draws, unlocked, above the layered items — exactly how the
/// renderer and the hit-test already treated a reference to a layer that
/// is gone), where a reference to a missing layer is not one and would be
/// written into an exported file. Deleting the items with the layer, as
/// InDesign does behind a warning, is a different, destructive gesture
/// that a caller composes from `RemoveNode`s; the inverse here puts the
/// layer back and each item back onto it.
pub(super) fn apply_remove_layer(
    doc: &mut Document,
    layer_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let layers = &mut doc.designmap.layers;
    let idx = layers
        .iter()
        .position(|l| l.self_id == layer_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::Layer(layer_id.to_string())))?;
    let captured = layers.remove(idx);
    // Its child layers move up to its own parent: none stays under a layer
    // the document no longer holds. The inverse puts them back.
    let mut restore = LayerRestore {
        parent_id: captured.parent_id.clone(),
        ..Default::default()
    };
    for layer in layers.iter_mut() {
        if layer.parent_id.as_deref() == Some(layer_id) {
            layer.parent_id = captured.parent_id.clone();
            restore.children.push(layer.self_id.clone());
        }
    }
    let back_on_layer = |node: NodeId| Operation::SetProperty {
        node,
        path: PropertyPath::ItemLayer,
        value: Value::Text(layer_id.to_string()),
    };
    let mut rehome: Vec<Operation> = Vec::new();
    for (i, parsed) in doc.spreads.iter_mut().enumerate() {
        let (named, unnamed) = clear_item_layer(&mut parsed.spread, layer_id);
        rehome.extend(named.into_iter().map(back_on_layer));
        restore
            .unnamed
            .extend(unnamed.into_iter().map(|(kind, index)| UnnamedItem {
                spread: Some(i),
                master: None,
                kind,
                index,
            }));
    }
    // Masters in a fixed order, so the inverse reads the same every run.
    let mut masters: Vec<&String> = doc.master_spreads.keys().collect();
    masters.sort();
    let masters: Vec<String> = masters.into_iter().cloned().collect();
    for key in masters {
        let Some(master) = doc.master_spreads.get_mut(&key) else {
            continue;
        };
        let (named, unnamed) = clear_item_layer(&mut master.spread, layer_id);
        rehome.extend(named.into_iter().map(|node| Operation::OnMaster {
            master_id: key.clone(),
            op: Box::new(back_on_layer(node)),
        }));
        restore
            .unnamed
            .extend(unnamed.into_iter().map(|(kind, index)| UnnamedItem {
                spread: None,
                master: Some(key.clone()),
                kind,
                index,
            }));
    }
    // Only a removal that left something no other op restores carries the
    // payload; the common inverse stays the plain insert it was.
    let restore = (restore.parent_id.is_some()
        || !restore.children.is_empty()
        || !restore.unnamed.is_empty())
    .then(|| serde_json::to_string(&restore).ok())
    .flatten();
    // Inverse: re-insert at the original index, then rename to
    // restore name + re-apply flags. We pack the restore into a
    // Batch so a single Cmd-Z reverses the whole removal.
    let restore_flags: Vec<Operation> = vec![
        Operation::SetProperty {
            node: NodeId::Layer(captured.self_id.clone()),
            path: PropertyPath::LayerName,
            value: Value::Text(captured.name.clone().unwrap_or_default()),
        },
        Operation::SetProperty {
            node: NodeId::Layer(captured.self_id.clone()),
            path: PropertyPath::LayerVisible,
            value: Value::Bool(captured.visible),
        },
        Operation::SetProperty {
            node: NodeId::Layer(captured.self_id.clone()),
            path: PropertyPath::LayerLocked,
            value: Value::Bool(captured.locked),
        },
        Operation::SetProperty {
            node: NodeId::Layer(captured.self_id.clone()),
            path: PropertyPath::LayerPrintable,
            value: Value::Bool(captured.printable),
        },
    ];
    let inverse = Operation::Batch {
        ops: std::iter::once(Operation::InsertLayer {
            position: idx,
            name: captured.name.clone().unwrap_or_default(),
            self_id: Some(captured.self_id.clone()),
            restore,
        })
        .chain(restore_flags)
        .chain(rehome)
        .collect(),
    };
    Ok(AppliedOperation {
        op: Operation::RemoveLayer {
            layer_id: layer_id.to_string(),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

// ── Swatch collection mutations ───────────────────────────────────
//
// A "swatch" in the editor's Swatches panel is a `<Color>` entry in
// `doc.palette.colors` (a `BTreeMap` keyed by `Self` id). Create / edit
// / delete mirror the layer-op pattern: each builds its own lossless
// inverse so a single Cmd-Z reverses it. A palette change can affect any
// frame that references the swatch, and we don't track which, so the
// invalidation is the conservative `structural` (forces a rebuild that
// re-resolves the palette) — there's no finer per-NodeId palette hint.

/// Build a `ColorEntry` from a wire `SwatchSpec` at a resolved id.
pub(super) fn color_entry_from_spec(self_id: String, spec: &SwatchSpec) -> paged_model::ColorEntry {
    paged_model::ColorEntry {
        self_id,
        name: spec.name.clone(),
        space: paged_model::ColorSpace::from_attr(&spec.space),
        value: spec.value.clone(),
        model: spec
            .model
            .as_deref()
            .map(paged_model::ColorModel::from_attr)
            .unwrap_or(paged_model::ColorModel::Process),
        alternate_space: spec
            .alternate_space
            .as_deref()
            .map(paged_model::ColorSpace::from_attr),
        alternate_value: spec.alternate_value.clone(),
        tint: spec.tint,
        alpha: spec.alpha,
        theme_ref: spec
            .theme_ref
            .as_ref()
            .filter(|r| paged_model::THEME_SLOTS.contains(&r.slot.as_str()))
            .map(|r| paged_model::ThemeRef {
                slot: r.slot.clone(),
                transforms: r.transforms.clone(),
            }),
    }
}

/// Capture a `ColorEntry` back into a `SwatchSpec` (for lossless
/// inverses). `self_id` is carried so a delete→undo recreates the
/// swatch at its original id.
pub fn swatch_spec_from_entry(entry: &paged_model::ColorEntry) -> SwatchSpec {
    SwatchSpec {
        self_id: Some(entry.self_id.clone()),
        name: entry.name.clone(),
        space: entry.space.as_attr().to_string(),
        value: entry.value.clone(),
        model: Some(entry.model.as_attr().to_string()),
        alternate_space: entry.alternate_space.map(|s| s.as_attr().to_string()),
        alternate_value: entry.alternate_value.clone(),
        tint: entry.tint,
        alpha: entry.alpha,
        pattern: None,
        theme_ref: entry.theme_ref.as_ref().map(|r| crate::ThemeRefSpec {
            slot: r.slot.clone(),
            transforms: r.transforms.clone(),
        }),
    }
}

pub(super) fn apply_create_swatch(
    doc: &mut Document,
    spec: &SwatchSpec,
) -> Result<AppliedOperation, OperationError> {
    if spec.pattern.is_some() {
        return apply_create_pattern_swatch(doc, spec);
    }
    let colors = &mut doc.palette.colors;
    let self_id = match &spec.self_id {
        Some(s) => {
            if colors.contains_key(s) {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => {
            // Deterministic, non-colliding `Color/u<n>` — mirrors the
            // layer-op id assignment.
            let mut n = colors.len();
            let mut id = format!("Color/u{n}");
            while colors.contains_key(&id) {
                n += 1;
                id = format!("Color/u{n}");
            }
            id
        }
    };
    let entry = color_entry_from_spec(self_id.clone(), spec);
    // A spot (or Lab, gray, mixed-ink) swatch never follows a theme slot
    // (engine ADR 1057): refuse, with the reason, rather than drop the link.
    if entry.theme_ref.is_some() {
        if let Some(reason) = super::theme::follow_error(&entry) {
            return Err(OperationError::InvalidDocumentMetadata { reason });
        }
    }
    colors.insert(self_id.clone(), entry);
    // Echo the resolved id back in the recorded op so a redo (or a
    // remote replay) reuses it verbatim.
    let mut resolved_spec = spec.clone();
    resolved_spec.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateSwatch {
            spec: resolved_spec,
        },
        inverse: Operation::DeleteSwatch { swatch_id: self_id },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_edit_swatch(
    doc: &mut Document,
    swatch_id: &str,
    spec: &SwatchSpec,
) -> Result<AppliedOperation, OperationError> {
    if doc.palette.patterns.contains_key(swatch_id) {
        return apply_edit_pattern_swatch(doc, swatch_id, spec);
    }
    let colors = &mut doc.palette.colors;
    let existing =
        colors
            .get(swatch_id)
            .ok_or_else(|| OperationError::CollectionEntryNotFound {
                collection: "swatch".to_string(),
                id: swatch_id.to_string(),
            })?;
    // Capture the prior state for the inverse before overwriting.
    let prior = swatch_spec_from_entry(existing);
    // Replace the editable fields in place; the id (map key) is the
    // identity and never changes here.
    let mut updated = color_entry_from_spec(swatch_id.to_string(), spec);
    // A swatch that follows a theme slot (engine ADR 1056) keeps following
    // it: the reference is the theme's, not the spec's.
    updated.theme_ref = existing.theme_ref.clone();
    if updated.theme_ref.is_some() {
        if let Some(reason) = super::theme::follow_error(&updated) {
            return Err(OperationError::InvalidDocumentMetadata {
                reason: format!("{reason} (the swatch follows a theme slot now)"),
            });
        }
    }
    colors.insert(swatch_id.to_string(), updated);
    Ok(AppliedOperation {
        op: Operation::EditSwatch {
            swatch_id: swatch_id.to_string(),
            spec: spec.clone(),
        },
        inverse: Operation::EditSwatch {
            swatch_id: swatch_id.to_string(),
            spec: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_delete_swatch(
    doc: &mut Document,
    swatch_id: &str,
) -> Result<AppliedOperation, OperationError> {
    if let Some(captured) = doc.palette.patterns.remove(swatch_id) {
        return Ok(AppliedOperation {
            op: Operation::DeleteSwatch {
                swatch_id: swatch_id.to_string(),
            },
            inverse: Operation::CreateSwatch {
                spec: pattern_swatch_spec(&captured),
            },
            invalidation: InvalidationHint {
                structural: true,
                ..Default::default()
            },
        });
    }
    let colors = &mut doc.palette.colors;
    let captured =
        colors
            .remove(swatch_id)
            .ok_or_else(|| OperationError::CollectionEntryNotFound {
                collection: "swatch".to_string(),
                id: swatch_id.to_string(),
            })?;
    // Inverse recreates the swatch at its original id with every field.
    let inverse = Operation::CreateSwatch {
        spec: swatch_spec_from_entry(&captured),
    };
    Ok(AppliedOperation {
        op: Operation::DeleteSwatch {
            swatch_id: swatch_id.to_string(),
        },
        inverse,
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

// ── Engine ADR 1041 — pattern swatches ────────────────────────────

/// A pattern swatch as the `SwatchSpec` that recreates it (for lossless
/// inverses).
pub fn pattern_swatch_spec(entry: &paged_model::PatternEntry) -> SwatchSpec {
    SwatchSpec {
        self_id: Some(entry.self_id.clone()),
        name: entry.name.clone(),
        space: String::new(),
        value: Vec::new(),
        model: None,
        alternate_space: None,
        alternate_value: Vec::new(),
        tint: None,
        alpha: None,
        pattern: Some(crate::operation::PatternSpec::from_model(entry)),
        theme_ref: None,
    }
}

fn pattern_of(
    spec: &SwatchSpec,
    self_id: String,
) -> Result<paged_model::PatternEntry, OperationError> {
    let Some(pattern) = &spec.pattern else {
        return Err(OperationError::InvalidSwatch {
            id: self_id,
            reason: "a pattern swatch's edit carries a `pattern`".to_string(),
        });
    };
    pattern
        .to_model(self_id.clone(), spec.name.clone())
        .map_err(|reason| OperationError::InvalidSwatch {
            id: self_id,
            reason,
        })
}

fn apply_create_pattern_swatch(
    doc: &mut Document,
    spec: &SwatchSpec,
) -> Result<AppliedOperation, OperationError> {
    let patterns = &doc.palette.patterns;
    let self_id = match &spec.self_id {
        Some(s) => {
            if !s.starts_with(paged_model::PATTERN_ID_PREFIX) {
                return Err(OperationError::InvalidSwatch {
                    id: s.clone(),
                    reason: format!(
                        "a pattern swatch's id starts with `{}`",
                        paged_model::PATTERN_ID_PREFIX
                    ),
                });
            }
            if patterns.contains_key(s) {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => {
            let mut n = patterns.len();
            let mut id = format!("Pattern/u{n}");
            while patterns.contains_key(&id) {
                n += 1;
                id = format!("Pattern/u{n}");
            }
            id
        }
    };
    let entry = pattern_of(spec, self_id.clone())?;
    doc.palette.patterns.insert(self_id.clone(), entry);
    let mut resolved_spec = spec.clone();
    resolved_spec.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateSwatch {
            spec: resolved_spec,
        },
        inverse: Operation::DeleteSwatch { swatch_id: self_id },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

fn apply_edit_pattern_swatch(
    doc: &mut Document,
    swatch_id: &str,
    spec: &SwatchSpec,
) -> Result<AppliedOperation, OperationError> {
    let entry = pattern_of(spec, swatch_id.to_string())?;
    let prior = doc
        .palette
        .patterns
        .insert(swatch_id.to_string(), entry)
        .map(|p| pattern_swatch_spec(&p))
        .ok_or_else(|| OperationError::CollectionEntryNotFound {
            collection: "swatch".to_string(),
            id: swatch_id.to_string(),
        })?;
    Ok(AppliedOperation {
        op: Operation::EditSwatch {
            swatch_id: swatch_id.to_string(),
            spec: spec.clone(),
        },
        inverse: Operation::EditSwatch {
            swatch_id: swatch_id.to_string(),
            spec: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

// ── Gradient + colour-group collection mutations ──────────────────
//
// Same shape as swatches (typed spec ↔ entry; create/edit/delete with
// lossless inverses), over `doc.palette.gradients` / `.color_groups`.

pub(super) fn gradient_kind_from_attr(s: &str) -> paged_model::GradientKind {
    match s {
        "Linear" => paged_model::GradientKind::Linear,
        "Radial" => paged_model::GradientKind::Radial,
        "Conic" => paged_model::GradientKind::Conic,
        _ => paged_model::GradientKind::Unknown,
    }
}

pub(super) fn gradient_kind_as_attr(k: paged_model::GradientKind) -> &'static str {
    match k {
        paged_model::GradientKind::Linear => "Linear",
        paged_model::GradientKind::Radial => "Radial",
        paged_model::GradientKind::Conic => "Conic",
        paged_model::GradientKind::Unknown => "Unknown",
    }
}

pub(super) fn gradient_entry_from_spec(
    self_id: String,
    spec: &GradientSpec,
) -> paged_model::GradientEntry {
    paged_model::GradientEntry {
        self_id,
        name: spec.name.clone(),
        kind: gradient_kind_from_attr(&spec.kind),
        stops: spec
            .stops
            .iter()
            .map(|s| paged_model::GradientStopRef {
                stop_color: s.stop_color.clone(),
                location_pct: s.location_pct,
                midpoint_pct: s.midpoint_pct,
                // Engine ADR 1007 — an opacity outside 0..=100 is clamped;
                // 100 is the default and stored as absent, so a stop the
                // panel set back to opaque serialises as it did before.
                opacity_pct: s
                    .opacity_pct
                    .filter(|o| o.is_finite())
                    .map(|o| o.clamp(0.0, 100.0))
                    .filter(|o| *o < 100.0),
                inline_color: s.color.as_ref().map(|c| paged_model::InlineStopColor {
                    space: paged_model::ColorSpace::from_attr(&c.space),
                    value: c.value.clone(),
                }),
            })
            .collect(),
    }
}

pub fn gradient_spec_from_entry(entry: &paged_model::GradientEntry) -> GradientSpec {
    GradientSpec {
        self_id: Some(entry.self_id.clone()),
        name: entry.name.clone(),
        kind: gradient_kind_as_attr(entry.kind).to_string(),
        stops: entry
            .stops
            .iter()
            .map(|s| GradientStopSpec {
                stop_color: s.stop_color.clone(),
                location_pct: s.location_pct,
                midpoint_pct: s.midpoint_pct,
                opacity_pct: s.opacity_pct,
                color: s.inline_color.as_ref().map(|c| StopColorSpec {
                    space: c.space.as_attr().to_string(),
                    value: c.value.clone(),
                }),
            })
            .collect(),
    }
}

/// B-04 — mint a page-item id (`u<hex>`) unique across every id in
/// the document on the shared `u<hex>` line (page items, groups,
/// tables, anchored frames, the hyperlink trio, …). Mutate-side twin
/// of the canvas `mint_page_item_id_with_offset`; both read the same
/// floor, [`crate::ids::highest_u_hex_id`], so a lone create and a
/// batched one name the same id.
pub(super) fn mint_group_id(doc: &paged_scene::Document) -> String {
    format!("u{:x}", crate::ids::highest_u_hex_id(doc) + 1)
}

/// Resolve a leaf-member NodeId to its `FrameRef` within `spread`.
pub(super) fn leaf_frame_ref(
    spread: &paged_model::Spread,
    node: &NodeId,
) -> Option<paged_model::FrameRef> {
    use paged_model::FrameRef;
    let find = |id: &str, ids: Vec<Option<&str>>| -> Option<usize> {
        ids.iter().position(|s| *s == Some(id))
    };
    match node {
        NodeId::TextFrame(id) => find(
            id,
            spread
                .text_frames
                .iter()
                .map(|f| f.self_id.as_deref())
                .collect(),
        )
        .map(FrameRef::TextFrame),
        NodeId::Rectangle(id) => find(
            id,
            spread
                .rectangles
                .iter()
                .map(|f| f.self_id.as_deref())
                .collect(),
        )
        .map(FrameRef::Rectangle),
        NodeId::Oval(id) => find(
            id,
            spread.ovals.iter().map(|f| f.self_id.as_deref()).collect(),
        )
        .map(FrameRef::Oval),
        NodeId::GraphicLine(id) => find(
            id,
            spread
                .graphic_lines
                .iter()
                .map(|f| f.self_id.as_deref())
                .collect(),
        )
        .map(FrameRef::GraphicLine),
        NodeId::Polygon(id) => find(
            id,
            spread
                .polygons
                .iter()
                .map(|f| f.self_id.as_deref())
                .collect(),
        )
        .map(FrameRef::Polygon),
        _ => None,
    }
}

/// W1.20 (groups v2) — resolve a member NodeId to its `FrameRef`,
/// extending `leaf_frame_ref` with `NodeId::Group` so `createGroup`
/// can nest an existing group (group-of-groups).
pub(super) fn member_frame_ref(
    spread: &paged_model::Spread,
    node: &NodeId,
) -> Option<paged_model::FrameRef> {
    use paged_model::FrameRef;
    match node {
        NodeId::Group(id) => spread
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(id.as_str()))
            .map(FrameRef::Group),
        other => leaf_frame_ref(spread, other),
    }
}

/// W1.20 — map a `FrameRef` back to the `NodeId` of the page item it
/// addresses (leaf shapes AND `Group`s, unlike the leaf-only inline
/// resolver `apply_dissolve_group` used in v1). Returns `None` for an
/// id-less frame.
pub(super) fn node_for_frame_ref(
    spread: &paged_model::Spread,
    r: paged_model::FrameRef,
) -> Option<NodeId> {
    use paged_model::FrameRef;
    Some(match r {
        FrameRef::TextFrame(i) => NodeId::TextFrame(spread.text_frames.get(i)?.self_id.clone()?),
        FrameRef::Rectangle(i) => NodeId::Rectangle(spread.rectangles.get(i)?.self_id.clone()?),
        FrameRef::Oval(i) => NodeId::Oval(spread.ovals.get(i)?.self_id.clone()?),
        FrameRef::GraphicLine(i) => {
            NodeId::GraphicLine(spread.graphic_lines.get(i)?.self_id.clone()?)
        }
        FrameRef::Polygon(i) => NodeId::Polygon(spread.polygons.get(i)?.self_id.clone()?),
        FrameRef::Group(i) => NodeId::Group(spread.groups.get(i)?.self_id.clone()?),
        FrameRef::Instance(i) => NodeId::Instance(spread.instances.get(i)?.self_id.clone()?),
    })
}

/// Plugin-metadata write cap: keeps documents loadable and the Label
/// mechanism friendly to other IDML consumers (facility design §2).
pub(super) const PLUGIN_METADATA_MAX_BYTES: usize = 64 * 1024;

/// Locate the spread holding a leaf page item by NodeId. Returns the
/// spread index so the caller can borrow mutably afterwards.
pub(super) fn find_spread_for_leaf(doc: &Document, node: &NodeId) -> Option<usize> {
    fn has<'a>(mut ids: impl Iterator<Item = Option<&'a str>>, id: &str) -> bool {
        ids.any(|s| s == Some(id))
    }
    for (si, parsed) in doc.spreads.iter().enumerate() {
        let s = &parsed.spread;
        let found = match node {
            NodeId::TextFrame(id) => has(s.text_frames.iter().map(|f| f.self_id.as_deref()), id),
            NodeId::Rectangle(id) => has(s.rectangles.iter().map(|f| f.self_id.as_deref()), id),
            NodeId::Oval(id) => has(s.ovals.iter().map(|f| f.self_id.as_deref()), id),
            NodeId::GraphicLine(id) => {
                has(s.graphic_lines.iter().map(|f| f.self_id.as_deref()), id)
            }
            NodeId::Polygon(id) => has(s.polygons.iter().map(|f| f.self_id.as_deref()), id),
            NodeId::Instance(id) => has(s.instances.iter().map(|f| f.self_id.as_deref()), id),
            _ => false,
        };
        if found {
            return Some(si);
        }
    }
    None
}

/// Plugin-metadata carrier (decision 9 facility) — set / replace /
/// delete one Label `KeyValuePair` in the reserved `x-paged:`
/// namespace. Gates BEFORE any mutation: key prefix, 64 KiB cap, and
/// the JSON envelope `{ v: number >= 1, data: object, … }`. The
/// inverse carries the prev snapshot so undo restores exactly
/// (including "was absent").
pub(super) fn apply_plugin_metadata(
    doc: &mut Document,
    node: &NodeId,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let invalid = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::PluginMetadata,
        reason,
    };
    let Value::PluginMetadata {
        key,
        value: new_value,
        caller,
        ..
    } = value
    else {
        return Err(invalid("expected Value::PluginMetadata".into()));
    };
    plugin_metadata_gate(key, new_value.as_deref(), caller.as_deref()).map_err(invalid)?;
    // A page's labels live on its spread, keyed by the page's own id.
    let si = match node {
        NodeId::Page(pid) => doc.spreads.iter().position(|parsed| {
            parsed
                .spread
                .pages
                .iter()
                .any(|p| p.self_id.as_deref() == Some(pid.as_str()))
        }),
        _ => find_spread_for_leaf(doc, node),
    };
    let Some(si) = si else {
        return Err(OperationError::NodeNotFound(node.clone()));
    };

    // ---- mutation ----
    let self_id = node.self_id().to_string();
    let labels = &mut doc.spreads[si].spread.labels;
    let prev: Option<String> = labels
        .get(&self_id)
        .and_then(|entries| entries.iter().find(|(k, _)| k == key))
        .map(|(_, v)| v.clone());
    match new_value {
        Some(v) => {
            let entries = labels.entry(self_id).or_default();
            match entries.iter_mut().find(|(k, _)| k == key) {
                Some(slot) => slot.1 = v.clone(),
                None => entries.push((key.clone(), v.clone())),
            }
        }
        None => {
            if let Some(entries) = labels.get_mut(&self_id) {
                entries.retain(|(k, _)| k != key);
                if entries.is_empty() {
                    labels.remove(&self_id);
                }
            }
        }
    }

    Ok(AppliedOperation {
        op: Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::PluginMetadata,
            value: Value::PluginMetadata {
                key: key.clone(),
                value: new_value.clone(),
                caller: caller.clone(),
                prev: Some(prev.clone()),
            },
        },
        inverse: Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::PluginMetadata,
            // The inverse is an engine-authoritative restore, not a
            // plugin call — no caller gate (B-16).
            value: Value::PluginMetadata {
                key: key.clone(),
                value: prev,
                caller: None,
                prev: Some(new_value.clone()),
            },
        },
        // Metadata is invisible to the renderer — no invalidation.
        invalidation: InvalidationHint::default(),
    })
}

/// The plugin-metadata write gate, shared by the page-item carrier and the
/// v69 document-scoped one: reserved key namespace, the optional B-16
/// caller namespace, the 64 KiB cap, and the JSON envelope. Runs BEFORE
/// any mutation.
pub(super) fn plugin_metadata_gate(
    key: &str,
    new_value: Option<&str>,
    caller: Option<&str>,
) -> Result<(), String> {
    if !key.starts_with("x-paged:") || key.len() <= "x-paged:".len() {
        return Err(format!(
            "metadata keys live in the reserved namespace: expected \"x-paged:<plugin>\", got \"{key}\""
        ));
    }
    // B-16 — caller-identity gate (additive). When the request names a
    // calling plugin, the engine enforces that the key lives in THAT
    // plugin's namespace, mirroring the SDK door's `foreignMetadataKey`.
    // A bundle holding the raw handle can no longer write another
    // plugin's `x-paged:<other>` by passing `caller`. `None` (the
    // editor / pre-B-16 callers) keeps the prior behaviour.
    if let Some(caller) = caller {
        let own = format!("x-paged:{caller}");
        if key != own {
            return Err(format!(
                "caller \"{caller}\" may only write its own namespace \"{own}\", not \"{key}\""
            ));
        }
    }
    if let Some(v) = new_value {
        if v.len() > PLUGIN_METADATA_MAX_BYTES {
            return Err(format!(
                "metadata value is {} bytes; the cap is {PLUGIN_METADATA_MAX_BYTES} (assets belong in the asset store, not inline)",
                v.len()
            ));
        }
        let parsed: serde_json::Value = serde_json::from_str(v)
            .map_err(|e| format!("metadata value must be the JSON envelope: {e}"))?;
        let envelope_ok = parsed.as_object().is_some_and(|o| {
            o.get("v")
                .and_then(serde_json::Value::as_u64)
                .is_some_and(|n| n >= 1)
                && o.get("data").is_some_and(serde_json::Value::is_object)
        });
        if !envelope_ok {
            return Err(
                "metadata envelope must be { v: <int >= 1>, data: {…}, engine?: {…} }".into(),
            );
        }
    }
    Ok(())
}

/// v69 — `Operation::SetDocumentMetadata`: set / replace / delete one
/// document-scoped Label entry (`DesignMap::labels`). Gated exactly like
/// [`apply_plugin_metadata`]; the inverse restores the prior value.
pub(super) fn apply_document_metadata(
    doc: &mut Document,
    key: &str,
    new_value: &Option<String>,
    caller: &Option<String>,
) -> Result<AppliedOperation, OperationError> {
    plugin_metadata_gate(key, new_value.as_deref(), caller.as_deref())
        .map_err(|reason| OperationError::InvalidDocumentMetadata { reason })?;
    let labels = &mut doc.designmap.labels;
    let prev = labels
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.clone());
    match new_value {
        Some(v) => match labels.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 = v.clone(),
            None => labels.push((key.to_string(), v.clone())),
        },
        None => labels.retain(|(k, _)| k != key),
    }
    Ok(AppliedOperation {
        op: Operation::SetDocumentMetadata {
            key: key.to_string(),
            value: new_value.clone(),
            caller: caller.clone(),
        },
        // An engine-authoritative restore, not a plugin call: no caller.
        inverse: Operation::SetDocumentMetadata {
            key: key.to_string(),
            value: prev,
            caller: None,
        },
        // Invisible to the renderer.
        invalidation: InvalidationHint::default(),
    })
}

/// v71 — `Operation::CreateTextVariable`: add one `<TextVariable>`
/// definition. The id must be free and the name unique — a second
/// definition of a name would make `textVariable[name=…]` ambiguous and
/// InDesign refuses it too.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_create_text_variable(
    doc: &mut Document,
    self_id: &str,
    name: &str,
    variable_type: &Option<String>,
    contents: &Option<String>,
    text_before: &Option<String>,
    text_after: &Option<String>,
) -> Result<AppliedOperation, OperationError> {
    let refuse = |reason: String| OperationError::InvalidValue {
        node: NodeId::TextVariable(self_id.to_string()),
        path: PropertyPath::TextVariableName,
        reason,
    };
    if name.is_empty() || self_id.is_empty() {
        return Err(refuse("a text variable needs a name".into()));
    }
    let vars = &mut doc.designmap.text_variables;
    if vars.iter().any(|v| v.self_id == self_id) {
        return Err(refuse(format!("text variable {self_id:?} already exists")));
    }
    if vars.iter().any(|v| v.name.as_deref() == Some(name)) {
        return Err(refuse(format!(
            "a text variable named {name:?} already exists"
        )));
    }
    let variable_type = variable_type
        .clone()
        .or_else(|| Some("CustomTextType".to_string()));
    vars.push(paged_model::TextVariable {
        self_id: self_id.to_string(),
        name: Some(name.to_string()),
        variable_type: variable_type.clone(),
        contents: contents.clone(),
        text_before: text_before.clone(),
        text_after: text_after.clone(),
        ..Default::default()
    });
    Ok(AppliedOperation {
        op: Operation::CreateTextVariable {
            self_id: self_id.to_string(),
            name: name.to_string(),
            variable_type,
            contents: contents.clone(),
            text_before: text_before.clone(),
            text_after: text_after.clone(),
        },
        inverse: Operation::DeleteTextVariable {
            variable_id: self_id.to_string(),
        },
        // A definition with no instance draws nothing.
        invalidation: InvalidationHint::default(),
    })
}

/// v71 — `Operation::DeleteTextVariable`. Refused while an instance of
/// the variable is still in a story; the inverse re-creates the
/// definition from the fields `CreateTextVariable` carries (type,
/// contents, decoration) — enough for the custom variables this op pair
/// authors; a built-in's date format or running-header style is not
/// restored.
pub(super) fn apply_delete_text_variable(
    doc: &mut Document,
    variable_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let in_use = doc
        .stories
        .iter()
        .flat_map(|s| s.story.paragraphs.iter())
        .flat_map(|p| p.runs.iter())
        .filter(|r| r.text_variable.as_deref() == Some(variable_id))
        .count();
    if in_use > 0 {
        return Err(OperationError::InvalidValue {
            node: NodeId::TextVariable(variable_id.to_string()),
            path: PropertyPath::TextVariableName,
            reason: format!(
                "text variable {variable_id:?} still has {in_use} instance(s) in the text — \
                 delete them first"
            ),
        });
    }
    let vars = &mut doc.designmap.text_variables;
    let i = vars
        .iter()
        .position(|v| v.self_id == variable_id)
        .ok_or_else(|| OperationError::NodeNotFound(NodeId::TextVariable(variable_id.into())))?;
    let v = vars.remove(i);
    Ok(AppliedOperation {
        op: Operation::DeleteTextVariable {
            variable_id: variable_id.to_string(),
        },
        inverse: Operation::CreateTextVariable {
            self_id: v.self_id,
            name: v.name.unwrap_or_default(),
            variable_type: v.variable_type,
            contents: v.contents,
            text_before: v.text_before,
            text_after: v.text_after,
        },
        invalidation: InvalidationHint::default(),
    })
}

/// B-04 / W1.20 — group page items (leaf shapes OR existing groups,
/// the latter producing a nested group-of-groups). Fully validated
/// BEFORE any mutation (atomicity invariant). Members contiguous in
/// z-order group paint-neutrally (the group ref takes the earliest
/// member's `frames_in_order` slot, paint recursion emits members
/// there in stored order); scattered members deterministically
/// collect at the earliest slot. The inverse carries the original
/// slots so undo restores z-order EXACTLY either way.
pub(super) fn apply_create_group(
    doc: &mut paged_scene::Document,
    spec: &GroupSpec,
) -> Result<AppliedOperation, OperationError> {
    use paged_model::FrameRef;

    let invalid = |reason: String| OperationError::InvalidValue {
        node: NodeId::Group(spec.self_id.clone().unwrap_or_default()),
        path: PropertyPath::FrameTransform,
        reason,
    };

    if spec.members.is_empty() {
        return Err(invalid("a group needs at least one member".into()));
    }
    // Duplicate member ids.
    {
        let mut seen = std::collections::HashSet::new();
        for m in &spec.members {
            if !seen.insert(m.self_id().to_string()) {
                return Err(invalid(format!("duplicate member \"{}\"", m.self_id())));
            }
        }
    }
    // Locate the ONE spread holding every member; resolve FrameRefs.
    // `member_frame_ref` resolves Group members too (v2 nesting).
    let mut located: Option<(usize, Vec<FrameRef>)> = None;
    for (si, parsed) in doc.spreads.iter().enumerate() {
        let spread = &parsed.spread;
        let refs: Vec<Option<FrameRef>> = spec
            .members
            .iter()
            .map(|m| member_frame_ref(spread, m))
            .collect();
        if refs.iter().all(|r| r.is_some()) {
            located = Some((si, refs.into_iter().flatten().collect()));
            break;
        }
        if refs.iter().any(|r| r.is_some()) {
            return Err(invalid("all members must live on the same spread".into()));
        }
    }
    let Some((spread_idx, member_refs)) = located else {
        return Err(invalid("member not found in any spread".into()));
    };
    // Materialise the z-table when this spread never carried one (a
    // synthesised blank document built up via InsertNode keeps an empty
    // `frames_in_order` — register_frame_ref no-ops on the empty table).
    // The top-level membership check + z-slot lookups below require an
    // authoritative order; a COMPLETE materialisation equals the
    // renderer's legacy fallback, so it's render-neutral. `member_refs`
    // are kind+index FrameRefs, unaffected by this.
    super::insert_node::ensure_frames_in_order(&mut doc.spreads[spread_idx].spread);
    let spread = &doc.spreads[spread_idx].spread;
    // W1.20 — nested re-create (inverse-only): the new group nests
    // inside `parent` at a captured slot. Its members are expected to
    // be DIRECT members of that parent (they were spliced in by the
    // dissolve this inverts), not top-level `frames_in_order` entries —
    // so the placement / validation differs from a fresh top-level
    // create. Resolve the parent now.
    let nested_parent: Option<usize> = match &spec.parent {
        Some(p) => match spread
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(p.group_id.as_str()))
        {
            Some(gi) => Some(gi),
            None => {
                return Err(invalid(format!(
                    "parent group \"{}\" not found",
                    p.group_id
                )));
            }
        },
        None => None,
    };
    // Already grouped? A member may not already belong to a DIFFERENT
    // group. For the nested re-create the members legitimately sit in
    // the named parent (we're about to move them out of it), so skip
    // that one group in the scan.
    for (gi, g) in spread.groups.iter().enumerate() {
        if nested_parent == Some(gi) {
            continue;
        }
        for r in &member_refs {
            if g.members.contains(r) {
                return Err(invalid("a member already belongs to another group".into()));
            }
        }
    }
    if let Some(parent_idx) = nested_parent {
        // Nested path: every member must currently be a direct member
        // of the parent group.
        for r in &member_refs {
            if !spread.groups[parent_idx].members.contains(r) {
                return Err(invalid(
                    "nested-create member is not a direct child of the named parent".into(),
                ));
            }
        }
    } else {
        // Top-level path: every member must sit in frames_in_order.
        for r in &member_refs {
            if !spread.frames_in_order.contains(r) {
                return Err(invalid("member is not a top-level spread item".into()));
            }
        }
    }
    // Engine ADR 1010 — a clip group's top-most member is its clipping
    // path: a closed outline that hosts no pasted-in content of its own
    // (that content would surface inside the clip once the writer
    // lowers the group to paste-into).
    if spec.clip {
        let order_of = |r: &FrameRef| -> usize {
            match nested_parent {
                Some(pi) => spread.groups[pi].members.iter().position(|x| x == r),
                None => spread.frames_in_order.iter().position(|x| x == r),
            }
            .unwrap_or(0)
        };
        let top = member_refs
            .iter()
            .max_by_key(|r| order_of(r))
            .copied()
            .expect("members checked non-empty");
        if !matches!(
            top,
            FrameRef::Rectangle(_) | FrameRef::Oval(_) | FrameRef::Polygon(_)
        ) {
            return Err(invalid(
                "a clipping mask's top-most object must be a rectangle, oval or polygon".into(),
            ));
        }
        if let Some(top_id) = super::nested::frame_ref_self_id(spread, top) {
            if spread
                .nested_children
                .get(top_id)
                .is_some_and(|c| !c.is_empty())
            {
                return Err(invalid(
                    "a clipping mask's top-most object hosts pasted-in content (release it first)"
                        .into(),
                ));
            }
        }
    }
    // Mint or validate the id.
    let self_id = match &spec.self_id {
        Some(s) => {
            if spread
                .groups
                .iter()
                .any(|g| g.self_id.as_deref() == Some(s))
            {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => mint_group_id(doc),
    };

    // ---- mutation (validated; cannot fail past this point) ----
    let spread = &mut doc.spreads[spread_idx].spread;
    let new_group_idx = spread.groups.len();

    // A member group's stored transform is relative to the group holding
    // it, which becomes the new group: a new group that carries a
    // transform of its own (the re-create that undoes a dissolve) divides
    // it out, so the member's spread-space frame stays where it is.
    if let Some(inv) = spec
        .item_transform
        .and_then(crate::path_math::affine_inverse)
    {
        for r in &member_refs {
            if let FrameRef::Group(c) = *r {
                if let Some(g) = spread.groups.get_mut(c) {
                    g.item_transform = crate::group_frame::compose(Some(inv), g.item_transform)
                        .and_then(crate::group_frame::none_if_identity);
                }
            }
        }
    }

    // Inverse-only for the TOP-LEVEL create: the members' exact
    // pre-group `frames_in_order` slots, so undo restores scattered
    // z-order bytewise. Nested re-creates leave it `None` (the
    // dissolve they invert re-nests via its own captured inverse).
    let top_level_restore_slots: Option<Vec<u32>> = if let Some(parent_idx) = nested_parent {
        // Nested re-create: order members by their position in the
        // parent's `members` (the order the dissolve spliced them in),
        // splice them OUT, and reference the new group from the parent
        // at the recorded index.
        let parent_members = &spread.groups[parent_idx].members;
        let mut ordered: Vec<(usize, FrameRef)> = member_refs
            .iter()
            .map(|r| {
                let pos = parent_members
                    .iter()
                    .position(|x| x == r)
                    .expect("validated: member is a direct child of the parent");
                (pos, *r)
            })
            .collect();
        ordered.sort_by_key(|(pos, _)| *pos);
        let members_in_order: Vec<FrameRef> = ordered.iter().map(|(_, r)| *r).collect();
        spread.groups.push(paged_model::Group {
            self_id: Some(self_id.clone()),
            members: members_in_order.clone(),
            transparency: restored_transparency(spec),
            item_transform: spec.item_transform,
            // C-18: a scene-created group has no IDML corner attributes
            // to carry (and a group never renders them anyway).
            corner_radius: None,
            corner_option: None,
            corners: Default::default(),
            clip: spec.clip,
            effect_stack: Vec::new(),
        });
        // The recorded slot is where `FrameRef::Group(new_group_idx)`
        // goes in the parent's members. Remove the member entries (may
        // be `FrameRef::Group`s — sub-groups) FIRST, then insert the new
        // wrapper at the recorded slot (clamped post-removal).
        spread.groups[parent_idx]
            .members
            .retain(|r| !members_in_order.contains(r));
        let at = spec
            .parent
            .as_ref()
            .map(|p| p.index as usize)
            .unwrap_or(0)
            .min(spread.groups[parent_idx].members.len());
        spread.groups[parent_idx]
            .members
            .insert(at, FrameRef::Group(new_group_idx));
        None
    } else {
        // Top-level create: members ordered by frames_in_order slots;
        // the group ref takes the earliest member's slot (the InDesign
        // "group adopts the topmost member's z-position" rule).
        let mut ordered: Vec<(usize, FrameRef)> = member_refs
            .iter()
            .map(|r| {
                let pos = spread
                    .frames_in_order
                    .iter()
                    .position(|x| x == r)
                    .expect("validated above");
                (pos, *r)
            })
            .collect();
        ordered.sort_by_key(|(pos, _)| *pos);
        let earliest = ordered[0].0;
        let members_doc_order: Vec<FrameRef> = ordered.iter().map(|(_, r)| *r).collect();
        let slots: Vec<u32> = ordered.iter().map(|(pos, _)| *pos as u32).collect();
        spread.groups.push(paged_model::Group {
            self_id: Some(self_id.clone()),
            members: members_doc_order.clone(),
            transparency: restored_transparency(spec),
            item_transform: spec.item_transform,
            // C-18: a scene-created group has no IDML corner attributes
            // to carry (and a group never renders them anyway).
            corner_radius: None,
            corner_option: None,
            corners: Default::default(),
            clip: spec.clip,
            effect_stack: Vec::new(),
        });
        // Remove the member entries (which MAY be `FrameRef::Group`s in
        // v2 nested create), THEN re-insert the new group ref at the
        // earliest member's former slot. Removing first avoids the
        // ambiguity of "is this group ref a member or the new wrapper?".
        spread
            .frames_in_order
            .retain(|r| !members_doc_order.contains(r));
        let insert_at = earliest.min(spread.frames_in_order.len());
        spread
            .frames_in_order
            .insert(insert_at, FrameRef::Group(new_group_idx));
        Some(slots)
    };

    let mut resolved = spec.clone();
    resolved.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateGroup { spec: resolved },
        inverse: Operation::DissolveGroup {
            group_id: self_id,
            restore_slots: top_level_restore_slots,
        },
        invalidation: InvalidationHint {
            structural: true,
            frame_geometry: spec.members.clone(),
            ..Default::default()
        },
    })
}

/// C-63 — the `<BlendingSetting>` half of a re-created group. A fresh
/// create carries neither field, which is the default block.
///
/// The group's `drop_shadow` is not restored: nothing can set it (no
/// write arm) and nothing paints it, so it only ever arrives from a
/// file — the same standing as the corner attributes, which an
/// ungroup-then-undo has never restored either. Nor are R-10's
/// `isolate_blending` / `knockout_group`: carrying them would add fields
/// to the wire's `GroupSpec`, a protocol change this additive release
/// does not make — an undone ungroup comes back non-isolated and
/// non-knockout.
fn restored_transparency(spec: &GroupSpec) -> paged_model::GroupTransparency {
    paged_model::GroupTransparency {
        opacity: spec.opacity,
        blend_mode: spec.blend_mode.clone(),
        drop_shadow: None,
        ..Default::default()
    }
}

/// B-04 / W1.20 — dissolve a group; members are spliced back at the
/// group's slot in stored order — or, for an undo inverse carrying
/// `restore_slots`, at their exact pre-group indices.
///
/// v2: a NESTED group (one that is a member of a parent group) splices
/// its members into the PARENT's `members` at the group's slot, rather
/// than rejecting (v1) or surfacing them at the spread root. Member
/// EFFECTIVE transforms are pre-baked (they already compose the
/// dissolved group's `ItemTransform`), so the rendered geometry is
/// unchanged — the dissolve only removes the wrapper. The inverse
/// `CreateGroup` carries the captured parent link + the group's own
/// `ItemTransform` so re-grouping restores the exact prior structure.
/// `FrameRef::Group` indices above the removed entry are fixed up
/// across the spread (frames_in_order AND every group's members).
pub(super) fn apply_dissolve_group(
    doc: &mut paged_scene::Document,
    group_id: &str,
    restore_slots: Option<&[u32]>,
) -> Result<AppliedOperation, OperationError> {
    use paged_model::FrameRef;

    let node = NodeId::Group(group_id.to_string());
    let invalid = |reason: String| OperationError::InvalidValue {
        node: node.clone(),
        path: PropertyPath::FrameTransform,
        reason,
    };

    // Locate the group.
    let mut found: Option<(usize, usize)> = None;
    for (si, parsed) in doc.spreads.iter().enumerate() {
        if let Some(gi) = parsed
            .spread
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(group_id))
        {
            found = Some((si, gi));
            break;
        }
    }
    let Some((spread_idx, group_idx)) = found else {
        return Err(OperationError::NodeNotFound(node));
    };
    // C-84 — an EMPTY group (a file can hold one; a removal no longer
    // leaves one behind) has nothing to release, so dissolving it removes
    // it — through the removal that captures it whole. Its inverse used to
    // be a `CreateGroup` with no members, which is refused: the undo
    // failed and the group was gone.
    if doc.spreads[spread_idx].spread.groups[group_idx]
        .members
        .is_empty()
    {
        let removed = super::remove_node::apply_remove_node(doc, &node)?;
        return Ok(AppliedOperation {
            op: Operation::DissolveGroup {
                group_id: group_id.to_string(),
                restore_slots: restore_slots.map(<[u32]>::to_vec),
            },
            inverse: removed.inverse,
            invalidation: removed.invalidation,
        });
    }
    let spread = &doc.spreads[spread_idx].spread;

    // Where does this group live? Either nested inside a parent group
    // (splice members into the parent) or at the spread root (splice
    // into frames_in_order). v2 handles both.
    let parent_idx: Option<usize> = spread
        .groups
        .iter()
        .position(|g| g.members.contains(&FrameRef::Group(group_idx)));

    enum Site {
        /// `frames_in_order` slot (top-level group).
        Root(usize),
        /// (parent group index, position within parent.members).
        Nested(usize, usize),
    }
    let site = match parent_idx {
        Some(pi) => {
            let pos = spread.groups[pi]
                .members
                .iter()
                .position(|r| *r == FrameRef::Group(group_idx))
                .expect("parent contains this group (just found)");
            Site::Nested(pi, pos)
        }
        None => {
            if spread
                .nested_children
                .values()
                .any(|c| c.contains(&FrameRef::Group(group_idx)))
            {
                return Err(invalid(
                    "the group is pasted into a container (release it before ungrouping)".into(),
                ));
            }
            let Some(slot) = spread
                .frames_in_order
                .iter()
                .position(|r| *r == FrameRef::Group(group_idx))
            else {
                return Err(invalid("group is not a top-level spread item".into()));
            };
            Site::Root(slot)
        }
    };

    // Members → NodeIds for the inverse spec. v2 resolves nested
    // `FrameRef::Group` members too (a group-of-groups dissolves, its
    // sub-groups splicing up one level).
    let member_nodes: Option<Vec<NodeId>> = spread.groups[group_idx]
        .members
        .iter()
        .map(|r| node_for_frame_ref(spread, *r))
        .collect();
    let Some(member_nodes) = member_nodes else {
        return Err(invalid(
            "group has an id-less member that cannot round-trip".into(),
        ));
    };
    // Capture the parent-group id NOW (before the index fix-up shifts
    // `parent_idx`), for the inverse's nested re-create.
    let parent_link = match &site {
        Site::Nested(pi, pos) => {
            spread.groups[*pi]
                .self_id
                .clone()
                .map(|gid| crate::operation::NestedParent {
                    group_id: gid,
                    index: *pos as u32,
                })
        }
        Site::Root(_) => None,
    };

    // ---- mutation ----
    let spread = &mut doc.spreads[spread_idx].spread;
    // A member group's stored transform is relative to the group being
    // dissolved, and it now sits in that group's parent: the dissolved
    // group's own transform folds into it, so its spread-space frame stays
    // where it is (the leaves carry theirs composed already).
    if let Some(own) = spread.groups[group_idx].item_transform {
        let subs: Vec<usize> = spread.groups[group_idx]
            .members
            .iter()
            .filter_map(|r| match *r {
                FrameRef::Group(c) => Some(c),
                _ => None,
            })
            .collect();
        for c in subs {
            if let Some(g) = spread.groups.get_mut(c) {
                g.item_transform = crate::group_frame::compose(Some(own), g.item_transform)
                    .and_then(crate::group_frame::none_if_identity);
            }
        }
    }
    let group = spread.groups.remove(group_idx);

    match &site {
        Site::Root(slot) => {
            spread.frames_in_order.remove(*slot);
            match restore_slots {
                // Undo path: members back at their exact pre-group
                // indices (captured ascending, paired with member order).
                Some(slots) if slots.len() == group.members.len() => {
                    for (r, s) in group.members.iter().zip(slots) {
                        let at = (*s as usize).min(spread.frames_in_order.len());
                        spread.frames_in_order.insert(at, *r);
                    }
                }
                // User-initiated ungroup: members stay together at the
                // group's slot (the InDesign semantic).
                _ => {
                    for (k, r) in group.members.iter().enumerate() {
                        spread.frames_in_order.insert(slot + k, *r);
                    }
                }
            }
        }
        Site::Nested(parent_orig, pos) => {
            // Removing `group_idx` from `spread.groups` shifts every
            // later index down by one — including the parent's, if it
            // sat after the dissolved group. Recompute the parent index
            // post-removal.
            let parent_now = if *parent_orig > group_idx {
                *parent_orig - 1
            } else {
                *parent_orig
            };
            // Drop the group ref from the parent, splice the members in
            // at the same slot in stored order (geometry invariant: the
            // members keep their pre-baked effective transforms).
            spread.groups[parent_now].members.remove(*pos);
            for (k, r) in group.members.iter().enumerate() {
                spread.groups[parent_now].members.insert(pos + k, *r);
            }
        }
    }

    // Index fix-up: every FrameRef::Group(j) with j > group_idx
    // decrements, in frames_in_order AND in remaining groups' members.
    let fix = |r: &mut FrameRef| {
        if let FrameRef::Group(j) = r {
            if *j > group_idx {
                *j -= 1;
            }
        }
    };
    for r in spread.frames_in_order.iter_mut() {
        fix(r);
    }
    for g in spread.groups.iter_mut() {
        for r in g.members.iter_mut() {
            fix(r);
        }
    }
    // Engine ADR 1010: a group pasted into a container is named by the
    // container's children list, which steps down with the rest.
    for children in spread.nested_children.values_mut() {
        for r in children.iter_mut() {
            fix(r);
        }
    }

    Ok(AppliedOperation {
        op: Operation::DissolveGroup {
            group_id: group_id.to_string(),
            restore_slots: restore_slots.map(<[u32]>::to_vec),
        },
        inverse: Operation::CreateGroup {
            spec: GroupSpec {
                self_id: group.self_id.clone(),
                members: member_nodes,
                parent: parent_link,
                item_transform: group.item_transform,
                // C-63 — the wrapper's own opacity / blend go with it;
                // carry them so undo re-creates the group as it was.
                opacity: group.transparency.opacity,
                blend_mode: group.transparency.blend_mode.clone(),
                clip: group.clip,
            },
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// W1.20 (groups v2) — move/scale/rotate a group as a unit. `transform`
/// is the group's new STORED `ItemTransform`, relative to the group that
/// holds it (spread space for a top-level group), as IDML and the model
/// store it. Every descendant LEAF, whose transform is composed into
/// spread space, is rebased by the spread-space delta
/// `P ∘ new ∘ old⁻¹ ∘ P⁻¹` (`P` the group's parent frame; the identity
/// at top level, where this is `new ∘ old⁻¹`), so the members follow
/// rigidly and the renderer and the hit-tester agree. Nested groups keep
/// their stored transforms: they are relative to this group and move
/// with it. Inverse: the same op carrying the captured `prev`.
pub(super) fn apply_set_group_transform(
    doc: &mut paged_scene::Document,
    group_id: &str,
    transform: Option<[f32; 6]>,
    prev_arg: Option<[f32; 6]>,
    restore_leaves: Option<&[Option<[f32; 6]>]>,
) -> Result<AppliedOperation, OperationError> {
    use crate::group_frame::{none_if_identity, out_of_frame, parent_frame};
    use crate::path_math::{affine_multiply, group_rebase_delta, AFFINE_IDENTITY};
    use paged_model::FrameRef;

    let node = NodeId::Group(group_id.to_string());

    // Locate the group + its spread.
    let mut found: Option<(usize, usize)> = None;
    for (si, parsed) in doc.spreads.iter().enumerate() {
        if let Some(gi) = parsed
            .spread
            .groups
            .iter()
            .position(|g| g.self_id.as_deref() == Some(group_id))
        {
            found = Some((si, gi));
            break;
        }
    }
    let Some((spread_idx, group_idx)) = found else {
        return Err(OperationError::NodeNotFound(node));
    };

    let spread = &mut doc.spreads[spread_idx].spread;
    let g_old = spread.groups[group_idx].item_transform;
    let g_new = transform.unwrap_or(AFFINE_IDENTITY);
    // The captured previous value (for the inverse). On the inverse
    // pass the caller passes `prev_arg = None` and we recapture from the
    // live state, which is the just-applied `g_new` — exactly what the
    // inverse needs.
    let captured_prev = g_old;
    let _ = prev_arg;

    // The spread-space delta: `new ∘ old⁻¹` in the group's parent frame.
    // A singular old transform or parent frame (never in well-formed
    // IDML) makes the rebase a no-op rather than panicking.
    let delta = group_rebase_delta(g_old, g_new)
        .and_then(|d| out_of_frame(parent_frame(spread, group_idx), d));
    let Some(delta) = delta else {
        // Degenerate prior transform: still store the new own-transform
        // (no member rebase possible) so at least the group field is set.
        spread.groups[group_idx].item_transform = transform;
        return Ok(AppliedOperation {
            op: Operation::SetGroupTransform {
                group: group_id.to_string(),
                transform,
                prev: captured_prev,
                leaves: None,
            },
            inverse: Operation::SetGroupTransform {
                group: group_id.to_string(),
                transform: captured_prev,
                prev: transform,
                leaves: None,
            },
            invalidation: InvalidationHint {
                frame_geometry: vec![node],
                ..Default::default()
            },
        });
    };

    // Every descendant leaf, descending through nested groups (whose own
    // stored transforms stay as they are).
    let mut leaves: Vec<FrameRef> = Vec::new();
    fn walk(spread: &paged_model::Spread, gi: usize, leaves: &mut Vec<FrameRef>, depth: usize) {
        if depth > spread.groups.len() {
            return;
        }
        for m in &spread.groups[gi].members {
            match *m {
                FrameRef::Group(child) => walk(spread, child, leaves, depth + 1),
                leaf => leaves.push(leaf),
            }
        }
    }
    walk(spread, group_idx, &mut leaves, 0);

    // Rebase a leaf's effective transform: `leaf' = delta * leaf`
    // (`None` ⇒ identity leaf, so `leaf' = delta`). An exact-identity
    // result collapses back to `None` so an inverse op (`inv(delta)`
    // applied to the rebased value) restores the original `None`
    // bytewise — the common translate/undo path round-trips exactly.
    let rebase = |cur: Option<[f32; 6]>| -> Option<[f32; 6]> {
        none_if_identity(affine_multiply(delta, cur.unwrap_or(AFFINE_IDENTITY)))
    };
    // An undo or redo carries the leaves' stored transforms from before
    // the op it reverses and puts them back verbatim (finding SH-203).
    let restore = restore_leaves.filter(|r| r.len() == leaves.len());
    let mut captured_leaves: Vec<Option<[f32; 6]>> = Vec::with_capacity(leaves.len());
    for (k, leaf) in leaves.iter().enumerate() {
        // Engine ADR 1039 — an instance always has a transform.
        if let FrameRef::Instance(i) = *leaf {
            match spread.instances.get_mut(i) {
                Some(inst) => {
                    let cur = Some(inst.item_transform);
                    captured_leaves.push(cur);
                    let next = match restore {
                        Some(r) => r[k],
                        None => rebase(cur),
                    };
                    inst.item_transform = next.unwrap_or(AFFINE_IDENTITY);
                }
                None => captured_leaves.push(None),
            }
            continue;
        }
        let slot = match *leaf {
            FrameRef::TextFrame(i) => spread.text_frames.get_mut(i).map(|f| &mut f.item_transform),
            FrameRef::Rectangle(i) => spread.rectangles.get_mut(i).map(|f| &mut f.item_transform),
            FrameRef::Oval(i) => spread.ovals.get_mut(i).map(|f| &mut f.item_transform),
            FrameRef::GraphicLine(i) => spread
                .graphic_lines
                .get_mut(i)
                .map(|f| &mut f.item_transform),
            FrameRef::Polygon(i) => spread.polygons.get_mut(i).map(|f| &mut f.item_transform),
            FrameRef::Group(_) | FrameRef::Instance(_) => {
                unreachable!("walk descends into groups; instances are handled above")
            }
        };
        let Some(slot) = slot else {
            captured_leaves.push(None);
            continue;
        };
        captured_leaves.push(*slot);
        *slot = match restore {
            Some(r) => r[k],
            None => rebase(*slot),
        };
    }
    spread.groups[group_idx].item_transform = transform;

    // Invalidation: every leaf node id that moved (frame geometry).
    let mut moved: Vec<NodeId> = vec![node.clone()];
    for leaf in &leaves {
        if let Some(nid) = node_for_frame_ref(spread, *leaf) {
            moved.push(nid);
        }
    }

    Ok(AppliedOperation {
        op: Operation::SetGroupTransform {
            group: group_id.to_string(),
            transform,
            prev: captured_prev,
            leaves: restore.map(<[Option<[f32; 6]>]>::to_vec),
        },
        inverse: Operation::SetGroupTransform {
            group: group_id.to_string(),
            transform: captured_prev,
            prev: transform,
            leaves: Some(captured_leaves),
        },
        invalidation: InvalidationHint {
            frame_geometry: moved,
            ..Default::default()
        },
    })
}

pub(super) fn apply_create_gradient(
    doc: &mut Document,
    spec: &GradientSpec,
) -> Result<AppliedOperation, OperationError> {
    let gradients = &mut doc.palette.gradients;
    let self_id = match &spec.self_id {
        Some(s) => {
            if gradients.contains_key(s) {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => {
            let mut n = gradients.len();
            let mut id = format!("Gradient/u{n}");
            while gradients.contains_key(&id) {
                n += 1;
                id = format!("Gradient/u{n}");
            }
            id
        }
    };
    gradients.insert(
        self_id.clone(),
        gradient_entry_from_spec(self_id.clone(), spec),
    );
    let mut resolved = spec.clone();
    resolved.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateGradient { spec: resolved },
        inverse: Operation::DeleteGradient {
            gradient_id: self_id,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_edit_gradient(
    doc: &mut Document,
    gradient_id: &str,
    spec: &GradientSpec,
) -> Result<AppliedOperation, OperationError> {
    let gradients = &mut doc.palette.gradients;
    let existing =
        gradients
            .get(gradient_id)
            .ok_or_else(|| OperationError::CollectionEntryNotFound {
                collection: "gradient".to_string(),
                id: gradient_id.to_string(),
            })?;
    let prior = gradient_spec_from_entry(existing);
    gradients.insert(
        gradient_id.to_string(),
        gradient_entry_from_spec(gradient_id.to_string(), spec),
    );
    Ok(AppliedOperation {
        op: Operation::EditGradient {
            gradient_id: gradient_id.to_string(),
            spec: spec.clone(),
        },
        inverse: Operation::EditGradient {
            gradient_id: gradient_id.to_string(),
            spec: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_delete_gradient(
    doc: &mut Document,
    gradient_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let captured = doc.palette.gradients.remove(gradient_id).ok_or_else(|| {
        OperationError::CollectionEntryNotFound {
            collection: "gradient".to_string(),
            id: gradient_id.to_string(),
        }
    })?;
    Ok(AppliedOperation {
        op: Operation::DeleteGradient {
            gradient_id: gradient_id.to_string(),
        },
        inverse: Operation::CreateGradient {
            spec: gradient_spec_from_entry(&captured),
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn color_group_entry_from_spec(
    self_id: String,
    spec: &ColorGroupSpec,
) -> paged_model::ColorGroupEntry {
    paged_model::ColorGroupEntry {
        self_id,
        name: spec.name.clone(),
        members: spec.members.clone(),
    }
}

pub(super) fn apply_create_color_group(
    doc: &mut Document,
    spec: &ColorGroupSpec,
) -> Result<AppliedOperation, OperationError> {
    let groups = &mut doc.palette.color_groups;
    let self_id = match &spec.self_id {
        Some(s) => {
            if groups.contains_key(s) {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => {
            let mut n = groups.len();
            let mut id = format!("ColorGroup/u{n}");
            while groups.contains_key(&id) {
                n += 1;
                id = format!("ColorGroup/u{n}");
            }
            id
        }
    };
    groups.insert(
        self_id.clone(),
        color_group_entry_from_spec(self_id.clone(), spec),
    );
    let mut resolved = spec.clone();
    resolved.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateColorGroup { spec: resolved },
        inverse: Operation::DeleteColorGroup { group_id: self_id },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_edit_color_group(
    doc: &mut Document,
    group_id: &str,
    spec: &ColorGroupSpec,
) -> Result<AppliedOperation, OperationError> {
    let groups = &mut doc.palette.color_groups;
    let existing = groups
        .get(group_id)
        .ok_or_else(|| OperationError::CollectionEntryNotFound {
            collection: "color group".to_string(),
            id: group_id.to_string(),
        })?;
    let prior = ColorGroupSpec {
        self_id: Some(existing.self_id.clone()),
        name: existing.name.clone(),
        members: existing.members.clone(),
    };
    groups.insert(
        group_id.to_string(),
        color_group_entry_from_spec(group_id.to_string(), spec),
    );
    Ok(AppliedOperation {
        op: Operation::EditColorGroup {
            group_id: group_id.to_string(),
            spec: spec.clone(),
        },
        inverse: Operation::EditColorGroup {
            group_id: group_id.to_string(),
            spec: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_delete_color_group(
    doc: &mut Document,
    group_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let captured = doc.palette.color_groups.remove(group_id).ok_or_else(|| {
        OperationError::CollectionEntryNotFound {
            collection: "color group".to_string(),
            id: group_id.to_string(),
        }
    })?;
    Ok(AppliedOperation {
        op: Operation::DeleteColorGroup {
            group_id: group_id.to_string(),
        },
        inverse: Operation::CreateColorGroup {
            spec: ColorGroupSpec {
                self_id: Some(captured.self_id.clone()),
                name: captured.name.clone(),
                members: captured.members.clone(),
            },
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

// ── Numbering-list collection mutations (W1.22, engine gap 22) ─────
//
// `<NumberingList>` resources live in `doc.styles.numbering_lists`
// (BTreeMap keyed by `Self` id). CRUD mirrors the colour-group ops
// exactly. A list's `continue_across_stories` flag drives cross-story
// numbering continuity in the renderer, so the invalidation is the
// conservative `structural` (a change can reflow numbering across the
// whole document).

pub(super) fn numbering_list_def_from_spec(
    self_id: String,
    spec: &NumberingListSpec,
) -> paged_model::NumberingListDef {
    paged_model::NumberingListDef {
        self_id,
        name: spec.name.clone(),
        continue_across_stories: spec.continue_across_stories,
        continue_across_documents: spec.continue_across_documents,
        levels: spec.levels.iter().map(|l| l.to_def()).collect(),
    }
}

pub fn numbering_list_spec_from_def(def: &paged_model::NumberingListDef) -> NumberingListSpec {
    NumberingListSpec {
        self_id: Some(def.self_id.clone()),
        name: def.name.clone(),
        continue_across_stories: def.continue_across_stories,
        continue_across_documents: def.continue_across_documents,
        levels: def
            .levels
            .iter()
            .map(crate::operation::NumberingLevelSpec::from_def)
            .collect(),
    }
}

pub(super) fn apply_create_numbering_list(
    doc: &mut Document,
    spec: &NumberingListSpec,
) -> Result<AppliedOperation, OperationError> {
    let lists = &mut doc.styles.numbering_lists;
    let self_id = match &spec.self_id {
        Some(s) => {
            if lists.contains_key(s) {
                return Err(OperationError::DuplicateNodeId { id: s.clone() });
            }
            s.clone()
        }
        None => {
            let mut n = lists.len();
            let mut id = format!("NumberingList/u{n}");
            while lists.contains_key(&id) {
                n += 1;
                id = format!("NumberingList/u{n}");
            }
            id
        }
    };
    lists.insert(
        self_id.clone(),
        numbering_list_def_from_spec(self_id.clone(), spec),
    );
    let mut resolved = spec.clone();
    resolved.self_id = Some(self_id.clone());
    Ok(AppliedOperation {
        op: Operation::CreateNumberingList { spec: resolved },
        inverse: Operation::DeleteNumberingList { list_id: self_id },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_edit_numbering_list(
    doc: &mut Document,
    list_id: &str,
    spec: &NumberingListSpec,
) -> Result<AppliedOperation, OperationError> {
    let lists = &mut doc.styles.numbering_lists;
    let existing = lists
        .get(list_id)
        .ok_or_else(|| OperationError::CollectionEntryNotFound {
            collection: "numbering list".to_string(),
            id: list_id.to_string(),
        })?;
    let prior = numbering_list_spec_from_def(existing);
    lists.insert(
        list_id.to_string(),
        numbering_list_def_from_spec(list_id.to_string(), spec),
    );
    Ok(AppliedOperation {
        op: Operation::EditNumberingList {
            list_id: list_id.to_string(),
            spec: spec.clone(),
        },
        inverse: Operation::EditNumberingList {
            list_id: list_id.to_string(),
            spec: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_delete_numbering_list(
    doc: &mut Document,
    list_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let captured = doc.styles.numbering_lists.remove(list_id).ok_or_else(|| {
        OperationError::CollectionEntryNotFound {
            collection: "numbering list".to_string(),
            id: list_id.to_string(),
        }
    })?;
    Ok(AppliedOperation {
        op: Operation::DeleteNumberingList {
            list_id: list_id.to_string(),
        },
        inverse: Operation::CreateNumberingList {
            spec: numbering_list_spec_from_def(&captured),
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

// ── Style collection mutations ────────────────────────────────────
//
// Paragraph + character styles live in `doc.styles.{paragraph,character}_styles`
// (`BTreeMap` keyed by `Self` id). The two kinds are structurally
// identical for CRUD — same `self_id`/`name`/`based_on` fields — so a
// macro emits both, differing only in the def type, the map, the id
// prefix, and the `Operation` variants. Lossless delete-undo serialises
// the captured def to JSON (`restore_json`) and the create path
// deserialises it back verbatim (the defs are `Serialize + Deserialize`).
// Like swatches, a style change can affect many frames we don't track,
// so the invalidation is the conservative `structural`.

/// Finding PN-150 — the `ApplyStyle` ops that move every paragraph (or
/// run) carrying `style_id` onto its family's root style: the story body
/// and each table cell's own stream. Families other than paragraph and
/// character styles answer no moves.
fn style_reference_moves(doc: &Document, prefix: &str, style_id: &str) -> Vec<Operation> {
    use crate::operation::{CellAddr, StyleScope};
    let (scope, root) = match prefix {
        "ParagraphStyle" => (
            StyleScope::Paragraph,
            "ParagraphStyle/$ID/[No paragraph style]",
        ),
        "CharacterStyle" => (
            StyleScope::Character,
            "CharacterStyle/$ID/[No character style]",
        ),
        _ => return Vec::new(),
    };
    if style_id == root {
        return Vec::new();
    }
    let mut ops = Vec::new();
    let stream = |story_id: &str,
                  cell: Option<CellAddr>,
                  paragraphs: &[paged_model::Paragraph],
                  ops: &mut Vec<Operation>| {
        let mut offset: u32 = 0;
        for (index, para) in paragraphs.iter().enumerate() {
            let para_start = offset;
            match scope {
                StyleScope::Paragraph => {
                    if para.paragraph_style.as_deref() == Some(style_id) {
                        ops.push(Operation::ApplyStyle {
                            paragraph: Some(index as u32),
                            story_id: story_id.to_string(),
                            start: para_start,
                            end: para_start,
                            style: root.to_string(),
                            scope,
                            cell: cell.clone(),
                        });
                    }
                    offset += para
                        .runs
                        .iter()
                        .map(|r| r.text.chars().count() as u32)
                        .sum::<u32>();
                }
                StyleScope::Character => {
                    for run in &para.runs {
                        let len = run.text.chars().count() as u32;
                        if len > 0 && run.character_style.as_deref() == Some(style_id) {
                            ops.push(Operation::ApplyStyle {
                                paragraph: None,
                                story_id: story_id.to_string(),
                                start: offset,
                                end: offset + len,
                                style: root.to_string(),
                                scope,
                                cell: cell.clone(),
                            });
                        }
                        offset += len;
                    }
                }
            }
        }
    };
    for story in &doc.stories {
        let story_id = story.self_id.as_str();
        stream(story_id, None, &story.story.paragraphs, &mut ops);
        for para in &story.story.paragraphs {
            let Some(table) = para.table.as_ref() else {
                continue;
            };
            let Some(table_id) = table.self_id.clone() else {
                continue;
            };
            for c in &table.cells {
                let Some((col, row)) = c.coords() else {
                    continue;
                };
                let addr = CellAddr {
                    table_id: table_id.clone(),
                    row,
                    col,
                };
                stream(story_id, Some(addr), &c.paragraphs, &mut ops);
            }
        }
    }
    ops
}

macro_rules! style_crud {
    (
        $def:path, $map:ident, $prefix:literal,
        $create_fn:ident, $rename_fn:ident, $delete_fn:ident,
        $CreateOp:ident, $DeleteOp:ident, $RenameOp:ident, $label:literal
    ) => {
        pub(super) fn $create_fn(
            doc: &mut Document,
            self_id: Option<String>,
            name: Option<String>,
            based_on: Option<String>,
            restore_json: Option<&str>,
        ) -> Result<AppliedOperation, OperationError> {
            let map = &mut doc.styles.$map;
            // Lossless-restore path (the delete inverse): the def is
            // carried whole as JSON and inserted verbatim.
            if let Some(json) = restore_json {
                let def: $def =
                    serde_json::from_str(json).map_err(|e| OperationError::InvalidValue {
                        node: NodeId::Layer(String::new()),
                        path: PropertyPath::LayerName,
                        reason: format!("malformed {} restore payload: {e}", $label),
                    })?;
                let id = def.self_id.clone();
                if map.contains_key(&id) {
                    return Err(OperationError::DuplicateNodeId { id });
                }
                map.insert(id.clone(), def);
                return Ok(AppliedOperation {
                    op: Operation::$CreateOp {
                        self_id: Some(id.clone()),
                        name: None,
                        based_on: None,
                        restore_json: Some(json.to_string()),
                    },
                    inverse: Operation::$DeleteOp { style_id: id },
                    invalidation: InvalidationHint {
                        structural: true,
                        ..Default::default()
                    },
                });
            }
            // Fresh create: build a default def carrying name/based_on;
            // every other field defaults and resolves via the cascade.
            let id = match self_id {
                Some(s) => {
                    if map.contains_key(&s) {
                        return Err(OperationError::DuplicateNodeId { id: s });
                    }
                    s
                }
                None => {
                    let mut n = map.len();
                    let mut id = format!(concat!($prefix, "/u{}"), n);
                    while map.contains_key(&id) {
                        n += 1;
                        id = format!(concat!($prefix, "/u{}"), n);
                    }
                    id
                }
            };
            // Build via `default()` + field assignment rather than a
            // struct literal: a macro `$def:path` fragment can't head a
            // struct literal in expression position.
            let mut def = <$def>::default();
            def.self_id = id.clone();
            def.name = name.clone();
            def.based_on = based_on.clone();
            map.insert(id.clone(), def);
            Ok(AppliedOperation {
                op: Operation::$CreateOp {
                    self_id: Some(id.clone()),
                    name,
                    based_on,
                    restore_json: None,
                },
                inverse: Operation::$DeleteOp { style_id: id },
                invalidation: InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            })
        }

        pub(super) fn $rename_fn(
            doc: &mut Document,
            style_id: &str,
            name: &str,
        ) -> Result<AppliedOperation, OperationError> {
            let map = &mut doc.styles.$map;
            let def =
                map.get_mut(style_id)
                    .ok_or_else(|| OperationError::CollectionEntryNotFound {
                        collection: $label.to_string(),
                        id: style_id.to_string(),
                    })?;
            let prior = def.name.clone();
            def.name = Some(name.to_string());
            Ok(AppliedOperation {
                op: Operation::$RenameOp {
                    style_id: style_id.to_string(),
                    name: name.to_string(),
                },
                inverse: Operation::$RenameOp {
                    style_id: style_id.to_string(),
                    name: prior.unwrap_or_default(),
                },
                invalidation: InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            })
        }

        pub(super) fn $delete_fn(
            doc: &mut Document,
            style_id: &str,
        ) -> Result<AppliedOperation, OperationError> {
            // Finding PN-150: text that carries the style goes back on the
            // family's root style first (InDesign's Delete Style default,
            // "[No paragraph style]" / "[None]"), in one undo step with the
            // delete. The inner delete finds nothing left to move.
            let moves = style_reference_moves(doc, $prefix, style_id);
            if !moves.is_empty() && doc.styles.$map.contains_key(style_id) {
                let mut ops = moves;
                ops.push(Operation::$DeleteOp {
                    style_id: style_id.to_string(),
                });
                let applied = apply_inner(doc, &Operation::Batch { ops })?;
                return Ok(AppliedOperation {
                    op: Operation::$DeleteOp {
                        style_id: style_id.to_string(),
                    },
                    inverse: applied.inverse,
                    invalidation: applied.invalidation,
                });
            }
            let map = &mut doc.styles.$map;
            let captured =
                map.remove(style_id)
                    .ok_or_else(|| OperationError::CollectionEntryNotFound {
                        collection: $label.to_string(),
                        id: style_id.to_string(),
                    })?;
            // Serialize the captured def for a lossless create-inverse.
            let json =
                serde_json::to_string(&captured).map_err(|e| OperationError::InvalidValue {
                    node: NodeId::Layer(String::new()),
                    path: PropertyPath::LayerName,
                    reason: format!("failed to capture {} for undo: {e}", $label),
                })?;
            Ok(AppliedOperation {
                op: Operation::$DeleteOp {
                    style_id: style_id.to_string(),
                },
                inverse: Operation::$CreateOp {
                    self_id: None,
                    name: None,
                    based_on: None,
                    restore_json: Some(json),
                },
                invalidation: InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            })
        }
    };
}

style_crud!(
    paged_model::ParagraphStyleDef,
    paragraph_styles,
    "ParagraphStyle",
    apply_create_paragraph_style,
    apply_rename_paragraph_style,
    apply_delete_paragraph_style,
    CreateParagraphStyle,
    DeleteParagraphStyle,
    RenameParagraphStyle,
    "paragraph style"
);

style_crud!(
    paged_model::CharacterStyleDef,
    character_styles,
    "CharacterStyle",
    apply_create_character_style,
    apply_rename_character_style,
    apply_delete_character_style,
    CreateCharacterStyle,
    DeleteCharacterStyle,
    RenameCharacterStyle,
    "character style"
);

style_crud!(
    paged_model::ObjectStyleDef,
    object_styles,
    "ObjectStyle",
    apply_create_object_style,
    apply_rename_object_style,
    apply_delete_object_style,
    CreateObjectStyle,
    DeleteObjectStyle,
    RenameObjectStyle,
    "object style"
);

style_crud!(
    paged_model::CellStyleDef,
    cell_styles,
    "CellStyle",
    apply_create_cell_style,
    apply_rename_cell_style,
    apply_delete_cell_style,
    CreateCellStyle,
    DeleteCellStyle,
    RenameCellStyle,
    "cell style"
);

style_crud!(
    paged_model::TableStyleDef,
    table_styles,
    "TableStyle",
    apply_create_table_style,
    apply_rename_table_style,
    apply_delete_table_style,
    CreateTableStyle,
    DeleteTableStyle,
    RenameTableStyle,
    "table style"
);

// ── Style-property editing (SetStyleProperty) ─────────────────────
//
// Edits one field on a *style definition*, reusing the PropertyPath +
// Value vocabulary so the style-options panel shares the Character /
// Paragraph leaves. Each helper returns the prior `Value` so the
// inverse is a SetStyleProperty back to it. Paragraph + character defs
// are covered (the shipped style panels); object/cell/table editing
// raises `UnsupportedProperty` for now (extensible the same way).

/// Placeholder NodeId for style-targeted errors (styles aren't nodes);
/// keeps the error's `path` meaningful while signalling the target.
pub(super) fn style_node_marker(style_id: &str) -> NodeId {
    NodeId::Layer(style_id.to_string())
}

/// The three typographic fields both style kinds carry and neither
/// could set until 2026-09-11.
///
/// `ParagraphStyleDef` and `CharacterStyleDef` have modelled `font`,
/// `font_style` and `leading` since the parser learned to read them,
/// the cascade resolves them, and the renderer honours them — but
/// `SetStyleProperty` accepted only size, tracking and fill, so a style
/// panel could change a style's SIZE and not its TYPEFACE, from any
/// surface on the wire. Found by authoring a document whose styles are
/// "Avenir Black 20 pt" and "Minion Pro 8 pt": the size landed and the
/// face did not.
macro_rules! style_type_fields {
    ($def:expr, $path:expr, $value:expr, $type_err:expr) => {
        match $path {
            PropertyPath::CharacterFontFamily => {
                let Value::Text(s) = $value else {
                    return Err($type_err());
                };
                let prior = Value::Text($def.font.clone().unwrap_or_default());
                // The empty string CLEARS, matching the run-level
                // `CharacterFontFamily` arm and `ParagraphStyleNextStyle`
                // above — one spelling for "unset" across the file.
                $def.font = if s.is_empty() { None } else { Some(s.clone()) };
                Some(prior)
            }
            PropertyPath::CharacterFontStyle => {
                let Value::Text(s) = $value else {
                    return Err($type_err());
                };
                let prior = Value::Text($def.font_style.clone().unwrap_or_default());
                $def.font_style = if s.is_empty() { None } else { Some(s.clone()) };
                Some(prior)
            }
            PropertyPath::CharacterLeading => {
                let Value::Length(n) = $value else {
                    return Err($type_err());
                };
                let prior = Value::Length($def.leading);
                // `None` is IDML's `Auto`, which is why the value is an
                // Option rather than a number with a sentinel.
                $def.leading = *n;
                Some(prior)
            }
            _ => None,
        }
    };
}

pub(super) fn set_paragraph_style_field(
    def: &mut paged_model::ParagraphStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    let type_err = || OperationError::TypeMismatch {
        path,
        expected: "value kind for this style property".to_string(),
    };
    match path {
        PropertyPath::CharacterFontSize => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.point_size);
            def.point_size = *n;
            Ok(prior)
        }
        PropertyPath::CharacterTracking => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.tracking);
            def.tracking = *n;
            Ok(prior)
        }
        PropertyPath::CharacterFillColor => {
            let Value::ColorRef(c) = value else {
                return Err(type_err());
            };
            let prior = Value::ColorRef(def.fill_color.clone());
            def.fill_color = c.clone();
            Ok(prior)
        }
        PropertyPath::ParagraphSpaceBefore => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.space_before);
            def.space_before = *n;
            Ok(prior)
        }
        PropertyPath::ParagraphSpaceAfter => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.space_after);
            def.space_after = *n;
            Ok(prior)
        }
        PropertyPath::ParagraphFirstLineIndent => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.first_line_indent);
            def.first_line_indent = *n;
            Ok(prior)
        }
        PropertyPath::ParagraphJustification => {
            let Value::Text(s) = value else {
                return Err(type_err());
            };
            let prior = Value::Text(
                def.justification
                    .map(|j| j.as_idml().to_string())
                    .unwrap_or_default(),
            );
            // Like the paragraph-level arm: empty clears, an unknown
            // value is refused (it used to clear the style's alignment).
            def.justification = if s.is_empty() {
                None
            } else {
                Some(paged_model::Justification::from_idml(s).ok_or_else(|| {
                    OperationError::InvalidValue {
                        node: style_node_marker(style_id),
                        path,
                        reason: format!("unknown Justification: {s:?}"),
                    }
                })?)
            };
            Ok(prior)
        }
        PropertyPath::CharacterFontFamily
        | PropertyPath::CharacterFontStyle
        | PropertyPath::CharacterLeading => {
            Ok(style_type_fields!(def, path, value, type_err).expect("arm matched above"))
        }
        // styles.next-style (W1.22) — set the paragraph style's
        // `NextStyle` chain. Value is the next style's self id; the
        // empty string clears it (`None`). Prior is captured as the
        // current ref (or empty) so the inverse round-trips.
        PropertyPath::ParagraphStylePdfExportTag => {
            let Value::Text(s) = value else {
                return Err(type_err());
            };
            let prior = Value::Text(def.pdf_export_tag.clone().unwrap_or_default());
            def.pdf_export_tag = if s.is_empty() { None } else { Some(s.clone()) };
            Ok(prior)
        }
        PropertyPath::ParagraphStyleNextStyle => {
            let Value::Text(s) = value else {
                return Err(type_err());
            };
            let prior = Value::Text(def.next_style.clone().unwrap_or_default());
            def.next_style = if s.is_empty() { None } else { Some(s.clone()) };
            Ok(prior)
        }
        // The paragraph paths a style carries, set with the SAME field
        // helpers the paragraph-level setter uses, so the two levels cannot
        // disagree on a value kind or an undo default. These were all
        // refused here, so a Word document's synthesized styles lost their
        // indents, keeps, tabs and lists (plugin-doc lowers direct
        // formatting to styles; ADR 029).
        PropertyPath::ParagraphLeftIndent => {
            Ok(super::paragraph::set_para_length_field(path, value, &mut def.left_indent)?.0)
        }
        PropertyPath::ParagraphRightIndent => {
            Ok(super::paragraph::set_para_length_field(path, value, &mut def.right_indent)?.0)
        }
        PropertyPath::ParagraphHyphenationZone => {
            Ok(super::paragraph::set_para_length_field(path, value, &mut def.hyphenation_zone)?.0)
        }
        PropertyPath::ParagraphKeepWithNext => Ok(super::paragraph::set_para_opt_u32_length_field(
            path,
            value,
            &mut def.keep_with_next,
        )?
        .0),
        PropertyPath::ParagraphKeepLinesTogether => Ok(super::paragraph::set_para_bool_field(
            path,
            value,
            &mut def.keep_lines_together,
            false,
        )?
        .0),
        PropertyPath::ParagraphKeepAllLinesTogether => Ok(super::paragraph::set_para_bool_field(
            path,
            value,
            &mut def.keep_all_lines_together,
            false,
        )?
        .0),
        PropertyPath::ParagraphKeepFirstLines => {
            Ok(super::paragraph::set_para_opt_u32_length_field(
                path,
                value,
                &mut def.keep_first_lines,
            )?
            .0)
        }
        PropertyPath::ParagraphKeepLastLines => Ok(
            super::paragraph::set_para_opt_u32_length_field(path, value, &mut def.keep_last_lines)?
                .0,
        ),
        PropertyPath::ParagraphStartParagraph => {
            Ok(super::paragraph::set_para_start_paragraph_field(
                path,
                value,
                &mut def.start_paragraph,
            )?
            .0)
        }
        PropertyPath::ParagraphComposer => {
            Ok(super::paragraph::set_para_composer_field(path, value, &mut def.composer)?.0)
        }
        PropertyPath::ParagraphAutoLeading
        | PropertyPath::ParagraphSingleWordJustification
        | PropertyPath::ParagraphLastLineIndent
        | PropertyPath::ParagraphBalanceRaggedLines => Ok(
            super::paragraph::set_line_setting_field(path, value, &mut def.line_setting)
                .expect("a line-setting path")?
                .0,
        ),
        PropertyPath::ParagraphNumberingLevel
        | PropertyPath::ParagraphNumberingApplyRestartPolicy => Ok(
            super::paragraph::set_list_level_field(path, value, &mut def.list_level)
                .expect("a list-level path")?
                .0,
        ),
        PropertyPath::ParagraphSpanColumnType
        | PropertyPath::ParagraphSpanSplitColumnCount
        | PropertyPath::ParagraphSpanColumnMinSpaceBefore
        | PropertyPath::ParagraphSpanColumnMinSpaceAfter
        | PropertyPath::ParagraphSplitColumnInsideGutter
        | PropertyPath::ParagraphSplitColumnOutsideGutter => Ok(
            super::paragraph::set_span_columns_field(path, value, &mut def.span_columns)
                .expect("a span / split columns path")?
                .0,
        ),
        PropertyPath::ParagraphHyphenation => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.hyphenation, true)?.0)
        }
        PropertyPath::ParagraphListType => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.bullets_list_type)?.0)
        }
        PropertyPath::ParagraphNumberingFormat => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.numbering_format)?.0)
        }
        PropertyPath::ParagraphAppliedNumberingList => Ok(super::paragraph::set_para_text_field(
            path,
            value,
            &mut def.applied_numbering_list,
        )?
        .0),
        PropertyPath::ParagraphBulletsTextAfter
        | PropertyPath::ParagraphNumberingExpression
        | PropertyPath::ParagraphNumberingStartAt
        | PropertyPath::ParagraphNumberingContinue
        | PropertyPath::ParagraphBulletsCharacterStyle
        | PropertyPath::ParagraphNumberingCharacterStyle => {
            Ok(super::paragraph::set_list_marker_field(
                path,
                value,
                super::paragraph::ListMarkerSlots {
                    bullets_text_after: &mut def.bullets_text_after,
                    numbering_expression: &mut def.numbering_expression,
                    numbering_start_at: &mut def.numbering_start_at,
                    numbering_continue: &mut def.numbering_continue,
                    bullets_character_style: &mut def.bullets_character_style,
                    numbering_character_style: &mut def
                        .bullets_and_numbering_digits_character_style,
                },
            )
            .expect("a list-marker path")?
            .0)
        }
        PropertyPath::ParagraphBulletCharacter => {
            let Value::Text(s) = value else {
                return Err(type_err());
            };
            let prior = def
                .bullet_character
                .and_then(char::from_u32)
                .map(|c| c.to_string())
                .unwrap_or_default();
            def.bullet_character = s.chars().next().map(|c| c as u32);
            Ok(Value::Text(prior))
        }
        PropertyPath::ParagraphTabStops => {
            let Value::TabStops(stops) = value else {
                return Err(type_err());
            };
            let prior = def
                .tab_list
                .iter()
                .map(crate::operation::TabStopSpec::from_parse)
                .collect();
            def.tab_list = stops.iter().map(|s| s.to_parse()).collect();
            Ok(Value::TabStops(prior))
        }
        // Run-level fields a paragraph style carries (Word's pStyle rPr).
        PropertyPath::CharacterCase => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.capitalization)?.0)
        }
        PropertyPath::CharacterPosition => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.position)?.0)
        }
        PropertyPath::CharacterBaselineShift => {
            Ok(super::paragraph::set_para_length_field(path, value, &mut def.baseline_shift)?.0)
        }
        PropertyPath::CharacterUnderline => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.underline, false)?.0)
        }
        PropertyPath::CharacterStrikethru => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.strikethru, false)?.0)
        }
        // Ligatures default ON and kerning to the font's metrics; a style
        // may switch either off (Word's own default is neither).
        PropertyPath::CharacterLigatures => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.ligatures_on, true)?.0)
        }
        PropertyPath::CharacterKerningMethod => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.kerning_method)?.0)
        }
        // Engine ADR 1018 — Word's additions on a paragraph style.
        p if super::word::is_decoration_path(p) => Ok(super::word::set_decoration_field(
            &mut def.decorations,
            &mut def.underline,
            p,
            value,
        )
        .expect("a decoration path")?
        .0),
        p if super::word::is_shading_border_path(p) => {
            Ok(
                super::word::set_shading_border_field(&mut def.shading, &mut def.border, p, value)
                    .expect("a shading / border path")?
                    .0,
            )
        }
        // Engine ADR 1051 — direction and script slots on a paragraph style.
        PropertyPath::ParagraphDirection => {
            Ok(super::script::set_direction_field(&mut def.direction, path, value)?.0)
        }
        p if super::script::is_script_path(p) => {
            Ok(super::script::set_script_field(&mut def.script, p, value)
                .expect("a script path")?
                .0)
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

pub(super) fn set_character_style_field(
    def: &mut paged_model::CharacterStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    let type_err = || OperationError::TypeMismatch {
        path,
        expected: "value kind for this style property".to_string(),
    };
    match path {
        PropertyPath::CharacterFontSize => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.point_size);
            def.point_size = *n;
            Ok(prior)
        }
        PropertyPath::CharacterTracking => {
            let Value::Length(n) = value else {
                return Err(type_err());
            };
            let prior = Value::Length(def.tracking);
            def.tracking = *n;
            Ok(prior)
        }
        PropertyPath::CharacterFillColor => {
            let Value::ColorRef(c) = value else {
                return Err(type_err());
            };
            let prior = Value::ColorRef(def.fill_color.clone());
            def.fill_color = c.clone();
            Ok(prior)
        }
        PropertyPath::CharacterFontFamily
        | PropertyPath::CharacterFontStyle
        | PropertyPath::CharacterLeading => {
            Ok(style_type_fields!(def, path, value, type_err).expect("arm matched above"))
        }
        // As for paragraph styles: the run setter's field helpers.
        PropertyPath::CharacterCase => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.capitalization)?.0)
        }
        PropertyPath::CharacterPosition => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.position)?.0)
        }
        PropertyPath::CharacterBaselineShift => {
            Ok(super::paragraph::set_para_length_field(path, value, &mut def.baseline_shift)?.0)
        }
        PropertyPath::CharacterUnderline => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.underline, false)?.0)
        }
        PropertyPath::CharacterStrikethru => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.strikethru, false)?.0)
        }
        PropertyPath::CharacterNoBreak => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.no_break, false)?.0)
        }
        // Ligatures default ON and kerning to the font's metrics; a style
        // may switch either off (Word's own default is neither).
        PropertyPath::CharacterLigatures => {
            Ok(super::paragraph::set_para_bool_field(path, value, &mut def.ligatures_on, true)?.0)
        }
        PropertyPath::CharacterKerningMethod => {
            Ok(super::paragraph::set_para_text_field(path, value, &mut def.kerning_method)?.0)
        }
        // Engine ADR 1018 — Word's additions on a character style.
        p if super::word::is_decoration_path(p) => Ok(super::word::set_decoration_field(
            &mut def.decorations,
            &mut def.underline,
            p,
            value,
        )
        .expect("a decoration path")?
        .0),
        // Engine ADR 1051 — script slots on a character style.
        p if super::script::is_script_path(p) => {
            Ok(super::script::set_script_field(&mut def.script, p, value)
                .expect("a script path")?
                .0)
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

/// One `Option<String>` swatch slot from a `Value::ColorRef`.
fn style_color(
    path: PropertyPath,
    value: &Value,
    slot: &mut Option<String>,
) -> Result<Value, OperationError> {
    let Value::ColorRef(c) = value else {
        return Err(OperationError::TypeMismatch {
            path,
            expected: "ColorRef".to_string(),
        });
    };
    Ok(Value::ColorRef(std::mem::replace(slot, c.clone())))
}

/// One `Option<f32>` slot from a `Value::Length` (`None` inherits).
fn style_length(
    path: PropertyPath,
    value: &Value,
    slot: &mut Option<f32>,
) -> Result<Value, OperationError> {
    let Value::Length(n) = value else {
        return Err(OperationError::TypeMismatch {
            path,
            expected: "Length".to_string(),
        });
    };
    Ok(Value::Length(std::mem::replace(slot, *n)))
}

/// One `Option<u32>` count slot from a `Value::Length` carrying a whole
/// number.
fn style_count(
    path: PropertyPath,
    value: &Value,
    slot: &mut Option<u32>,
    style_id: &str,
) -> Result<Value, OperationError> {
    let Value::Length(n) = value else {
        return Err(OperationError::TypeMismatch {
            path,
            expected: "Length".to_string(),
        });
    };
    let next = match n {
        None => None,
        Some(n) if *n >= 0.0 && n.fract() == 0.0 => Some(*n as u32),
        Some(n) => {
            return Err(OperationError::InvalidValue {
                node: style_node_marker(style_id),
                path,
                reason: format!("a count is a whole number >= 0, not {n}"),
            })
        }
    };
    Ok(Value::Length(
        std::mem::replace(slot, next).map(|c| c as f32),
    ))
}

/// One `Option<String>` slot from a `Value::Text` (`""` clears).
fn style_text(
    path: PropertyPath,
    value: &Value,
    slot: &mut Option<String>,
) -> Result<Value, OperationError> {
    Ok(super::paragraph::set_para_text_field(path, value, slot)?.0)
}

fn set_object_style_field(
    def: &mut paged_model::ObjectStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    match path {
        PropertyPath::FrameFillColor => style_color(path, value, &mut def.fill_color),
        PropertyPath::FrameFillTint => style_length(path, value, &mut def.fill_tint),
        PropertyPath::FrameStrokeColor => style_color(path, value, &mut def.stroke_color),
        PropertyPath::FrameStrokeWeight => style_length(path, value, &mut def.stroke_weight),
        PropertyPath::ObjectStyleStrokeTint => style_length(path, value, &mut def.stroke_tint),
        // The all-corner setters set the four corners too: InDesign draws a
        // style's corners from its per-corner attributes alone and writes the
        // pair beside them (ADR 149). Undo replays the prior pair onto all
        // four, exact whenever the two agreed, as InDesign writes them.
        PropertyPath::ObjectStyleCornerRadius => {
            let prior = style_length(path, value, &mut def.corner_radius)?;
            for corner in &mut def.corners {
                corner.radius = def.corner_radius;
            }
            Ok(prior)
        }
        PropertyPath::ObjectStyleCornerOption => {
            let prior = style_text(path, value, &mut def.corner_option)?;
            let option = def
                .corner_option
                .as_deref()
                .and_then(paged_model::CornerOption::from_idml);
            for corner in &mut def.corners {
                corner.option = option;
            }
            Ok(prior)
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

fn set_cell_style_field(
    def: &mut paged_model::CellStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    match path {
        PropertyPath::CellFillColor => style_color(path, value, &mut def.fill_color),
        PropertyPath::CellFillTint => style_length(path, value, &mut def.fill_tint),
        PropertyPath::CellVerticalJustification => {
            style_text(path, value, &mut def.vertical_justification)
        }
        PropertyPath::CellStyleRotationAngle => style_length(path, value, &mut def.rotation_angle),
        PropertyPath::CellTopEdgeStrokeColor => {
            style_color(path, value, &mut def.top_edge_stroke_color)
        }
        PropertyPath::CellTopEdgeStrokeWeight => {
            style_length(path, value, &mut def.top_edge_stroke_weight)
        }
        PropertyPath::CellBottomEdgeStrokeColor => {
            style_color(path, value, &mut def.bottom_edge_stroke_color)
        }
        PropertyPath::CellBottomEdgeStrokeWeight => {
            style_length(path, value, &mut def.bottom_edge_stroke_weight)
        }
        PropertyPath::CellLeftEdgeStrokeColor => {
            style_color(path, value, &mut def.left_edge_stroke_color)
        }
        PropertyPath::CellLeftEdgeStrokeWeight => {
            style_length(path, value, &mut def.left_edge_stroke_weight)
        }
        PropertyPath::CellRightEdgeStrokeColor => {
            style_color(path, value, &mut def.right_edge_stroke_color)
        }
        PropertyPath::CellRightEdgeStrokeWeight => {
            style_length(path, value, &mut def.right_edge_stroke_weight)
        }
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

fn set_table_style_field(
    def: &mut paged_model::TableStyleDef,
    path: PropertyPath,
    value: &Value,
    style_id: &str,
) -> Result<Value, OperationError> {
    use PropertyPath as P;
    match path {
        P::TableStyleHeaderRegionCellStyle => {
            style_text(path, value, &mut def.header_region_cell_style)
        }
        P::TableStyleBodyRegionCellStyle => {
            style_text(path, value, &mut def.body_region_cell_style)
        }
        P::TableStyleFooterRegionCellStyle => {
            style_text(path, value, &mut def.footer_region_cell_style)
        }
        P::TableStyleLeftColumnRegionCellStyle => {
            style_text(path, value, &mut def.left_column_region_cell_style)
        }
        P::TableStyleRightColumnRegionCellStyle => {
            style_text(path, value, &mut def.right_column_region_cell_style)
        }
        P::TableStyleTopBorderStrokeColor => {
            style_color(path, value, &mut def.top_border_stroke_color)
        }
        P::TableStyleTopBorderStrokeWeight => {
            style_length(path, value, &mut def.top_border_stroke_weight)
        }
        P::TableStyleBottomBorderStrokeColor => {
            style_color(path, value, &mut def.bottom_border_stroke_color)
        }
        P::TableStyleBottomBorderStrokeWeight => {
            style_length(path, value, &mut def.bottom_border_stroke_weight)
        }
        P::TableStyleLeftBorderStrokeColor => {
            style_color(path, value, &mut def.left_border_stroke_color)
        }
        P::TableStyleLeftBorderStrokeWeight => {
            style_length(path, value, &mut def.left_border_stroke_weight)
        }
        P::TableStyleRightBorderStrokeColor => {
            style_color(path, value, &mut def.right_border_stroke_color)
        }
        P::TableStyleRightBorderStrokeWeight => {
            style_length(path, value, &mut def.right_border_stroke_weight)
        }
        P::TableStyleAlternatingFills => style_text(path, value, &mut def.alternating_fills),
        P::TableStyleStartRowFillColor => style_color(path, value, &mut def.start_row_fill_color),
        P::TableStyleStartRowFillCount => {
            style_count(path, value, &mut def.start_row_fill_count, style_id)
        }
        P::TableStyleStartRowFillTint => style_length(path, value, &mut def.start_row_fill_tint),
        P::TableStyleEndRowFillColor => style_color(path, value, &mut def.end_row_fill_color),
        P::TableStyleEndRowFillCount => {
            style_count(path, value, &mut def.end_row_fill_count, style_id)
        }
        P::TableStyleEndRowFillTint => style_length(path, value, &mut def.end_row_fill_tint),
        _ => Err(OperationError::UnsupportedProperty {
            node: style_node_marker(style_id),
            path,
        }),
    }
}

pub(super) fn apply_set_style_property(
    doc: &mut Document,
    collection: StyleCollection,
    style_id: &str,
    path: PropertyPath,
    value: &Value,
) -> Result<AppliedOperation, OperationError> {
    let not_found = || OperationError::CollectionEntryNotFound {
        collection: "style".to_string(),
        id: style_id.to_string(),
    };
    let prior = match collection {
        StyleCollection::Paragraph => {
            let def = doc
                .styles
                .paragraph_styles
                .get_mut(style_id)
                .ok_or_else(not_found)?;
            set_paragraph_style_field(def, path, value, style_id)?
        }
        StyleCollection::Character => {
            let def = doc
                .styles
                .character_styles
                .get_mut(style_id)
                .ok_or_else(not_found)?;
            set_character_style_field(def, path, value, style_id)?
        }
        // ADR 132 — object, cell and table style definitions. They were
        // parsed with every field and cascaded into the items that apply
        // them, and this arm refused every path, so no surface could edit
        // one.
        StyleCollection::Object => {
            let def = doc
                .styles
                .object_styles
                .get_mut(style_id)
                .ok_or_else(not_found)?;
            set_object_style_field(def, path, value, style_id)?
        }
        StyleCollection::Cell => {
            let def = doc
                .styles
                .cell_styles
                .get_mut(style_id)
                .ok_or_else(not_found)?;
            set_cell_style_field(def, path, value, style_id)?
        }
        StyleCollection::Table => {
            let def = doc
                .styles
                .table_styles
                .get_mut(style_id)
                .ok_or_else(not_found)?;
            set_table_style_field(def, path, value, style_id)?
        }
    };
    Ok(AppliedOperation {
        op: Operation::SetStyleProperty {
            collection,
            style_id: style_id.to_string(),
            path,
            value: value.clone(),
        },
        inverse: Operation::SetStyleProperty {
            collection,
            style_id: style_id.to_string(),
            path,
            value: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

/// The `based_on` slots of one style collection, by self id.
fn based_on_map(
    doc: &Document,
    collection: StyleCollection,
) -> std::collections::HashMap<String, Option<String>> {
    let s = &doc.styles;
    match collection {
        StyleCollection::Paragraph => s
            .paragraph_styles
            .iter()
            .map(|(k, v)| (k.clone(), v.based_on.clone()))
            .collect(),
        StyleCollection::Character => s
            .character_styles
            .iter()
            .map(|(k, v)| (k.clone(), v.based_on.clone()))
            .collect(),
        StyleCollection::Object => s
            .object_styles
            .iter()
            .map(|(k, v)| (k.clone(), v.based_on.clone()))
            .collect(),
        StyleCollection::Cell => s
            .cell_styles
            .iter()
            .map(|(k, v)| (k.clone(), v.based_on.clone()))
            .collect(),
        StyleCollection::Table => s
            .table_styles
            .iter()
            .map(|(k, v)| (k.clone(), v.based_on.clone()))
            .collect(),
    }
}

/// Engine ADR 1018 — whether making `style_id` inherit from `parent`
/// closes a loop: walking `parent`'s chain reaches `style_id`. A chain
/// that already loops (a damaged import) stops at the first repeat.
pub fn based_on_makes_cycle(
    parents: &std::collections::HashMap<String, Option<String>>,
    style_id: &str,
    parent: &str,
) -> bool {
    let mut seen = std::collections::HashSet::new();
    let mut cur = Some(parent.to_string());
    while let Some(id) = cur {
        if id == style_id {
            return true;
        }
        if !seen.insert(id.clone()) {
            return false;
        }
        cur = parents.get(&id).cloned().flatten();
    }
    false
}

pub(super) fn apply_set_style_based_on(
    doc: &mut Document,
    collection: StyleCollection,
    style_id: &str,
    based_on: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    let parents = based_on_map(doc, collection);
    let Some(prior) = parents.get(style_id).cloned() else {
        return Err(OperationError::CollectionEntryNotFound {
            collection: "style".to_string(),
            id: style_id.to_string(),
        });
    };
    let invalid = |reason: String| OperationError::InvalidValue {
        node: style_node_marker(style_id),
        path: PropertyPath::AppliedParagraphStyle,
        reason,
    };
    if let Some(parent) = based_on {
        if !parents.contains_key(parent) {
            return Err(invalid(format!(
                "no style {parent:?} to base {style_id:?} on"
            )));
        }
        if based_on_makes_cycle(&parents, style_id, parent) {
            return Err(invalid(format!(
                "{style_id:?} cannot be based on {parent:?}: {parent:?} already inherits from it"
            )));
        }
    }
    let next = based_on.map(str::to_string);
    let s = &mut doc.styles;
    let slot = match collection {
        StyleCollection::Paragraph => s
            .paragraph_styles
            .get_mut(style_id)
            .map(|d| &mut d.based_on),
        StyleCollection::Character => s
            .character_styles
            .get_mut(style_id)
            .map(|d| &mut d.based_on),
        StyleCollection::Object => s.object_styles.get_mut(style_id).map(|d| &mut d.based_on),
        StyleCollection::Cell => s.cell_styles.get_mut(style_id).map(|d| &mut d.based_on),
        StyleCollection::Table => s.table_styles.get_mut(style_id).map(|d| &mut d.based_on),
    }
    .expect("present in the map read above");
    *slot = next.clone();
    Ok(AppliedOperation {
        op: Operation::SetStyleBasedOn {
            collection,
            style_id: style_id.to_string(),
            based_on: next,
        },
        inverse: Operation::SetStyleBasedOn {
            collection,
            style_id: style_id.to_string(),
            based_on: prior,
        },
        invalidation: InvalidationHint {
            structural: true,
            ..Default::default()
        },
    })
}

pub(super) fn apply_batch(
    doc: &mut Document,
    children: &[Operation],
) -> Result<AppliedOperation, OperationError> {
    let mut applied_children: Vec<AppliedOperation> = Vec::with_capacity(children.len());
    let mut combined_invalidation = InvalidationHint::default();

    for (index, child) in children.iter().enumerate() {
        match apply_inner(doc, child) {
            Ok(applied) => {
                combined_invalidation.merge(applied.invalidation.clone());
                applied_children.push(applied);
            }
            Err(source) => {
                // Roll back already-applied children in reverse order.
                for applied in applied_children.iter().rev() {
                    // Best-effort: if rollback itself fails the doc is
                    // genuinely wedged. This shouldn't happen because
                    // we just applied the forward op and captured its
                    // inverse.
                    let _ = apply_inner(doc, &applied.inverse);
                }
                return Err(OperationError::BatchFailed {
                    failed_at: index,
                    source: Box::new(source),
                });
            }
        }
    }

    let inverses: Vec<Operation> = applied_children.iter().map(|a| a.inverse.clone()).collect();
    let inverse = invert_batch(inverses);

    Ok(AppliedOperation {
        op: Operation::Batch {
            ops: children.to_vec(),
        },
        inverse,
        invalidation: combined_invalidation,
    })
}
