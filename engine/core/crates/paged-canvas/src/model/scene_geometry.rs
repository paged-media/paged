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

//! The scene tree and geometry reads: bounds, element geometry, text outlines, path anchors
//! and planar regions.

use super::*;

/// The page of `spread` the spread-space point `(x, y)` lies on; `None` on the
/// pasteboard. An item is on the page its box's centre lies on.
pub(super) fn page_under(
    spread: &paged_model::Spread,
    x: f32,
    y: f32,
) -> Option<&paged_model::Page> {
    spread.pages.iter().find(|p| {
        let b = crate::hit::transform_bbox(p.bounds, p.item_transform);
        x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
    })
}

/// An item's spread-space `ItemTransform` as seen from the page it sits
/// on: the page's origin inside its spread folded in, so `bounds`
/// through it lands in page coordinates — the space the hit test's
/// `frameBounds`, carets, selection rects, cell rects and the inserts
/// use. Unchanged for a pasteboard item (`page` is `None`) and for a page
/// at its spread's origin, so a document made here reads as before.
pub(crate) fn page_space_transform(
    page: Option<&BuiltPage>,
    t: Option<[f32; 6]>,
) -> Option<[f32; 6]> {
    let Some((ox, oy)) = page.map(|p| p.spread_origin) else {
        return t;
    };
    if ox == 0.0 && oy == 0.0 {
        return t;
    }
    let [a, b, c, d, tx, ty] = t.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    Some([a, b, c, d, tx - ox, ty - oy])
}

/// Inspector P1 — translate a `FrameRef` into a tree node for the
/// scene-tree outline. Recurses through Groups so nested members
/// appear as children. Returns `None` for empty / unresolvable
/// references.
/// C-65 — an item's `x-paged:` Label entries, for its scene-tree node.
pub(super) fn tree_plugin_metadata(
    spread: &paged_model::Spread,
    id: &str,
) -> Vec<crate::channel::PluginMetadataEntry> {
    spread
        .labels
        .get(id)
        .map(|labels| {
            labels
                .iter()
                .filter(|(k, _)| k.starts_with("x-paged:"))
                .map(|(k, v)| crate::channel::PluginMetadataEntry {
                    key: k.clone(),
                    value: v.clone(),
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn frame_to_tree_node(
    spread: &paged_model::Spread,
    fr: paged_model::FrameRef,
) -> Option<crate::channel::SceneTreeNode> {
    frame_to_tree_node_at(spread, fr, 0)
}

/// Engine ADR 1010 — a container's pasted-in children are listed under
/// it, as a group's members are under the group, so a reader of the
/// tree sees every page item the document holds. `depth` bounds a
/// malformed cycle.
fn frame_to_tree_node_at(
    spread: &paged_model::Spread,
    fr: paged_model::FrameRef,
    depth: usize,
) -> Option<crate::channel::SceneTreeNode> {
    use crate::channel::SceneTreeNode;
    use crate::element_selection::ElementId;
    use paged_model::FrameRef;
    if depth > 64 {
        return None;
    }
    let pasted_in = |id: &str| -> Vec<SceneTreeNode> {
        spread
            .nested_children
            .get(id)
            .map(|children| {
                children
                    .iter()
                    .filter_map(|c| frame_to_tree_node_at(spread, *c, depth + 1))
                    .collect()
            })
            .unwrap_or_default()
    };
    // `$faded`: what holds the opacity and the blend mode of `$item`.
    macro_rules! own {
        ($item:expr, $faded:expr, $drawn:expr) => {
            OwnFacts {
                layer: $item.item_layer.as_deref(),
                locked: $item.locked,
                hidden: !$item.visible,
                effects: fades($faded.opacity, $faded.blend_mode.as_deref()) || $drawn,
            }
        };
        ($frame:expr) => {
            own!(
                $frame,
                $frame,
                $frame.drop_shadow.is_some()
                    || has_effect($frame.effects.as_ref())
                    || blends($frame.content_transparency.as_ref())
            )
        };
    }
    let node = |id: String, kind: &str, element: ElementId, own: OwnFacts| SceneTreeNode {
        id: Some(element),
        kind: kind.to_string(),
        label: format!("{kind} {id}"),
        plugin_metadata: Some(tree_plugin_metadata(spread, &id)),
        layer_id: own.layer.filter(|l| !l.is_empty()).map(str::to_string),
        name: spread
            .item_names
            .get(&id)
            .filter(|n| !n.is_empty())
            .cloned(),
        locked: own.locked.then_some(true),
        hidden: own.hidden.then_some(true),
        effects: own.effects.then_some(true),
        ..Default::default()
    };
    let leaf = |id: String, kind: &str, element: ElementId, own: OwnFacts| SceneTreeNode {
        children: pasted_in(&id),
        ..node(id, kind, element, own)
    };
    match fr {
        FrameRef::TextFrame(i) => spread.text_frames.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            Some(leaf(
                id.clone(),
                "TextFrame",
                ElementId::TextFrame(id),
                own!(f),
            ))
        }),
        FrameRef::Rectangle(i) => spread.rectangles.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            Some(leaf(
                id.clone(),
                "Rectangle",
                ElementId::Rectangle(id),
                own!(f),
            ))
        }),
        FrameRef::Oval(i) => spread.ovals.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            Some(leaf(id.clone(), "Oval", ElementId::Oval(id), own!(f)))
        }),
        FrameRef::Polygon(i) => spread.polygons.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            Some(leaf(id.clone(), "Polygon", ElementId::Polygon(id), own!(f)))
        }),
        FrameRef::GraphicLine(i) => spread.graphic_lines.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            let drawn = f.drop_shadow.is_some() || has_effect(f.effects.as_ref());
            let own = own!(f, f, drawn);
            Some(leaf(
                id.clone(),
                "GraphicLine",
                ElementId::GraphicLine(id),
                own,
            ))
        }),
        // Engine ADR 1039 — an instance is a leaf; the symbol it draws
        // rides its label.
        FrameRef::Instance(i) => spread.instances.get(i).and_then(|f| {
            let id = f.self_id.clone()?;
            let own = own!(f, f.overrides, false);
            let element = ElementId::Instance(id.clone());
            let mut node = leaf(id.clone(), "Instance", element, own);
            node.label = format!("Instance {id} ({})", f.symbol);
            Some(node)
        }),
        FrameRef::Group(i) => spread.groups.get(i).map(|g| {
            let id = g.self_id.clone().unwrap_or_else(|| format!("group#{i}"));
            let t = &g.transparency;
            // Object ▸ Lock and Hide write a group's members, not the group.
            let own = OwnFacts {
                effects: fades(t.opacity, t.blend_mode.as_deref()),
                ..Default::default()
            };
            SceneTreeNode {
                children: g
                    .members
                    .iter()
                    .filter_map(|m| frame_to_tree_node_at(spread, *m, depth + 1))
                    .collect(),
                clip: g.clip_member().is_some().then_some(true),
                ..node(id.clone(), "Group", ElementId::Group(id), own)
            }
        }),
    }
}

/// What the tree says of an item itself (engine ADR 1583).
#[derive(Default)]
struct OwnFacts<'a> {
    layer: Option<&'a str>,
    locked: bool,
    hidden: bool,
    effects: bool,
}

fn fades(opacity: Option<f32>, blend_mode: Option<&str>) -> bool {
    opacity.is_some_and(|o| o < 100.0) || blend_mode.is_some_and(|b| !matches!(b, "" | "Normal"))
}

/// Whether an item's content blends with what lies under the item.
fn blends(content: Option<&paged_model::TargetTransparency>) -> bool {
    content.is_some_and(|c| fades(None, c.blend_mode.as_deref()))
}

fn has_effect(effects: Option<&paged_model::FrameEffects>) -> bool {
    effects.is_some_and(|e| {
        e.inner_shadow.is_some()
            || e.outer_glow.is_some()
            || e.inner_glow.is_some()
            || e.bevel.is_some()
            || e.satin.is_some()
            || e.feather.is_some()
            || e.directional_feather.is_some()
            || e.gradient_feather.is_some()
    })
}

impl CanvasModel {
    /// Inspector P1 — build the scene-tree outline. Spread → Page →
    /// (group leaves OR top-level frames). Light enough to send
    /// eagerly; the panel can re-fetch on `mutationApplied`.
    pub fn scene_tree(&self) -> Vec<crate::channel::SceneTreeNode> {
        use crate::channel::SceneTreeNode;
        use paged_model::FrameRef;
        let folios = self.page_folios();
        let mut spread_nodes = Vec::with_capacity(self.scene.spreads.len());
        for (si, parsed) in self.scene.spreads.iter().enumerate() {
            let spread = &parsed.spread;
            let spread_label = spread
                .self_id
                .clone()
                .map(|id| format!("Spread {id}"))
                .unwrap_or_else(|| format!("Spread {}", si + 1));
            let mut page_nodes = Vec::with_capacity(spread.pages.len().max(1));
            // Single page node for now — the parser doesn't carry a
            // per-page frame map; all frames belong to the spread.
            // Per-page partitioning is a v2 refinement.
            let order: Vec<FrameRef> = if !spread.frames_in_order.is_empty() {
                spread.frames_in_order.clone()
            } else {
                let mut v: Vec<FrameRef> = Vec::new();
                v.extend((0..spread.text_frames.len()).map(FrameRef::TextFrame));
                v.extend((0..spread.rectangles.len()).map(FrameRef::Rectangle));
                v.extend((0..spread.ovals.len()).map(FrameRef::Oval));
                v.extend((0..spread.graphic_lines.len()).map(FrameRef::GraphicLine));
                v.extend((0..spread.polygons.len()).map(FrameRef::Polygon));
                v
            };
            let frame_nodes: Vec<SceneTreeNode> = order
                .into_iter()
                .filter_map(|fr| frame_to_tree_node(spread, fr))
                .collect();
            let label = spread
                .pages
                .first()
                .and_then(|p| folios.get(p.self_id.as_deref()?).cloned())
                .unwrap_or_else(|| "Page".to_string());
            page_nodes.push(SceneTreeNode {
                kind: "Page".to_string(),
                label,
                children: frame_nodes,
                ..Default::default()
            });
            spread_nodes.push(SceneTreeNode {
                kind: "Spread".to_string(),
                label: spread_label,
                children: page_nodes,
                ..Default::default()
            });
        }
        spread_nodes
    }

    pub fn group_leaves(&self, group_self_id: &str) -> Vec<crate::element_selection::ElementId> {
        use crate::element_selection::ElementId;
        let mut out = Vec::new();
        for parsed in &self.scene.spreads {
            let spread = &parsed.spread;
            let Some(group) = spread
                .groups
                .iter()
                .find(|g| g.self_id.as_deref() == Some(group_self_id))
            else {
                continue;
            };
            // Recurse via a worklist instead of true recursion so we
            // don't blow the stack on pathological group nesting.
            let mut stack: Vec<&paged_model::Group> = vec![group];
            while let Some(g) = stack.pop() {
                for member in &g.members {
                    match *member {
                        paged_model::FrameRef::TextFrame(i) => {
                            if let Some(f) = spread.text_frames.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::TextFrame(id.to_string()));
                                }
                            }
                        }
                        paged_model::FrameRef::Rectangle(i) => {
                            if let Some(f) = spread.rectangles.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::Rectangle(id.to_string()));
                                }
                            }
                        }
                        paged_model::FrameRef::Oval(i) => {
                            if let Some(f) = spread.ovals.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::Oval(id.to_string()));
                                }
                            }
                        }
                        paged_model::FrameRef::Polygon(i) => {
                            if let Some(f) = spread.polygons.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::Polygon(id.to_string()));
                                }
                            }
                        }
                        paged_model::FrameRef::GraphicLine(i) => {
                            if let Some(f) = spread.graphic_lines.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::GraphicLine(id.to_string()));
                                }
                            }
                        }
                        paged_model::FrameRef::Group(i) => {
                            if let Some(nested) = spread.groups.get(i) {
                                stack.push(nested);
                            }
                        }
                        paged_model::FrameRef::Instance(i) => {
                            if let Some(f) = spread.instances.get(i) {
                                if let Some(id) = f.self_id.as_deref() {
                                    out.push(ElementId::Instance(id.to_string()));
                                }
                            }
                        }
                    }
                }
            }
            break;
        }
        out
    }

    /// Aftercare-A — `RequestWordBounds` accessor. Reconstructs the
    /// story's byte-text (paragraphs joined by the synthetic
    /// inter-paragraph `\n`, matching the offset convention the caret /
    /// line-bounds / hit-test paths share) and returns the
    /// `[start, end)` byte span of the word (per UAX-29 word
    /// segmentation) containing `offset`. The editor's double-click
    /// word-selection drives this. `None` when the story id doesn't
    /// resolve or the story has no text. See [`geometry::word_bounds`]
    /// for the whitespace / boundary / clamp behaviour.
    pub fn word_bounds(
        &self,
        story_id: &str,
        cell: Option<&crate::selection::TextCellAddr>,
        offset: u32,
    ) -> Option<crate::geometry::WordBounds> {
        let text = self.stream_byte_text(story_id, cell)?;
        crate::geometry::word_bounds(&text, offset)
    }

    /// `RequestCaretNav` — where the caret at `offset` goes in
    /// `direction`: a line up or down on the laid-out lines, or a step along
    /// the stream's text (engine ADR 1517). `None` when it stays.
    pub fn caret_nav(
        &self,
        story_id: &str,
        cell: &Option<crate::selection::TextCellAddr>,
        offset: u32,
        direction: crate::geometry::CaretDirection,
    ) -> Option<u32> {
        use crate::geometry::CaretDirection;
        if matches!(direction, CaretDirection::Up | CaretDirection::Down) {
            return crate::geometry::caret_nav(self.built(), story_id, cell, offset, direction);
        }
        let text = self.stream_byte_text(story_id, cell.as_ref())?;
        crate::caret_step::caret_step(&text, offset, direction)
    }

    /// W1.23 — the `[start, end)` byte span of the paragraph containing
    /// `offset`, per the stream's reconstructed byte string (paragraphs
    /// joined by the synthetic inter-paragraph `\n`). Backs the caret's
    /// triple-click paragraph-selection. Mirrors [`Self::word_bounds`]
    /// exactly: same reconstruction, same byte-offset address space.
    pub fn paragraph_bounds(
        &self,
        story_id: &str,
        cell: Option<&crate::selection::TextCellAddr>,
        offset: u32,
    ) -> Option<crate::geometry::ParagraphBounds> {
        let text = self.stream_byte_text(story_id, cell)?;
        crate::geometry::paragraph_bounds(&text, offset)
    }

    /// W1.13 — reconstruct the byte-text of a paragraph stream: the
    /// story body when `cell` is `None`, or the named cell's paragraphs
    /// when `cell` is `Some`. Paragraphs are joined with the single
    /// synthetic `\n` that the offset contract accounts for, so the
    /// string is index-compatible with every stream offset on the wire.
    /// `None` when the story / table / cell address doesn't resolve.
    pub(crate) fn stream_byte_text(
        &self,
        story_id: &str,
        cell: Option<&crate::selection::TextCellAddr>,
    ) -> Option<String> {
        let paragraphs = self.stream_paragraphs(story_id, cell)?;
        let mut text = String::new();
        for (i, para) in paragraphs.iter().enumerate() {
            if i > 0 {
                text.push('\n');
            }
            for run in &para.runs {
                text.push_str(&run.text);
            }
        }
        Some(text)
    }

    /// The paragraphs of a text stream: a story's body, or one cell of a
    /// table in it.
    pub(crate) fn stream_paragraphs(
        &self,
        story_id: &str,
        cell: Option<&crate::selection::TextCellAddr>,
    ) -> Option<&[paged_model::Paragraph]> {
        let story = self.scene.stories.iter().find(|s| s.self_id == story_id)?;
        match cell {
            None => Some(story.story.paragraphs.as_slice()),
            Some(addr) => paged_model::cell_paragraphs_in(
                &story.story.paragraphs,
                &addr.table_id,
                addr.col,
                addr.row,
            )
            .map(|v| v.as_slice()),
        }
    }

    /// The built page a spread item belongs to: the page of its PARENT
    /// spread that holds its transformed centroid, the rule
    /// `element_geometry`, `path_anchors` and `moveFrame` share.
    /// Restricting the search to the parent spread is what makes
    /// cross-spread duplicates route correctly: a clone in spread B's
    /// vecs carries bounds in spread-B coords, which would alias
    /// spread A's page rectangles in a flat all-pages search. `None`
    /// is the pasteboard.
    pub(crate) fn host_page(
        &self,
        spread: &paged_model::Spread,
        bounds: paged_model::Bounds,
        item_transform: Option<[f32; 6]>,
    ) -> Option<&BuiltPage> {
        let aabb = crate::hit::transform_bbox(bounds, item_transform);
        let host = page_under(
            spread,
            (aabb.left + aabb.right) * 0.5,
            (aabb.top + aabb.bottom) * 0.5,
        )?;
        let sid = host.self_id.as_deref()?;
        self.built().pages.iter().find(|bp| bp.id.as_str() == sid)
    }

    /// `moveFrame` writes the transform `element_geometry` reads, which
    /// is in the space of the page the item sits on; the document stores
    /// it in spread space. Map one back to the other through the origin
    /// of the item's CURRENT page, so a read, a step and a write move the
    /// item by exactly the step (a pasteboard item reads and writes in
    /// spread space).
    pub(super) fn spread_space_transform(&self, frame_id: &str, transform: [f32; 6]) -> [f32; 6] {
        let placed = self.scene.spreads.iter().find_map(|parsed| {
            let s = &parsed.spread;
            let hit = |id: &Option<String>| id.as_deref() == Some(frame_id);
            s.text_frames
                .iter()
                .find(|f| hit(&f.self_id))
                .map(|f| (f.bounds, f.item_transform))
                .or_else(|| {
                    s.rectangles
                        .iter()
                        .find(|f| hit(&f.self_id))
                        .map(|f| (f.bounds, f.item_transform))
                })
                .or_else(|| {
                    s.ovals
                        .iter()
                        .find(|f| hit(&f.self_id))
                        .map(|f| (f.bounds, f.item_transform))
                })
                .or_else(|| {
                    s.polygons
                        .iter()
                        .find(|f| hit(&f.self_id))
                        .map(|f| (f.bounds, f.item_transform))
                })
                .or_else(|| {
                    s.graphic_lines
                        .iter()
                        .find(|f| hit(&f.self_id))
                        .map(|f| (f.bounds, f.item_transform))
                })
                .map(|(b, t)| (s, b, t))
        });
        let origin = placed
            .and_then(|(s, b, t)| self.host_page(s, b, t))
            .map_or((0.0, 0.0), |bp| bp.spread_origin);
        let [a, b, c, d, tx, ty] = transform;
        [a, b, c, d, tx + origin.0, ty + origin.1]
    }

    pub fn element_geometry(
        &self,
        ids: &[crate::element_selection::ElementId],
    ) -> Vec<crate::channel::ElementGeometryItem> {
        use crate::element_selection::ElementId;
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            // Aftercare-A — per-cell geometry. A `TableCell` resolves
            // against the BuiltPage's retained `cell_rects` (the W3.A1
            // hit-test map), not a spread page-item vec. The rect is
            // already page-local pt (`(0,0)` = page top-left, the
            // `LineLayout` frame), so it needs no `item_transform`:
            // the overlay consumes `bounds` directly. `bounds` follows
            // the `[top, left, bottom, right]` convention by mapping
            // the cell rect `[x, y, w, h]` → `[y, x, y+h, x+w]`. The
            // editor's cell overlay upgrades from the table AABB to
            // this precise cell rect.
            if let ElementId::TableCell {
                story_id,
                table_id,
                row,
                col,
            } = id
            {
                for bp in &self.built().pages {
                    if let Some(cr) = bp.cell_rects.iter().find(|cr| {
                        cr.story_id == *story_id
                            && cr.table_id == *table_id
                            && cr.row == *row
                            && cr.col == *col
                    }) {
                        let [x, y, w, h] = cr.rect;
                        out.push(crate::channel::ElementGeometryItem {
                            id: id.clone(),
                            // C-23 — a table cell is resolved from a
                            // BUILT PAGE's retained rect, so it is
                            // page-owned by construction: a cell cannot
                            // be on the pasteboard without its table
                            // being there, and a pasteboard table has
                            // no laid-out cell rects to find.
                            page_id: Some(bp.id.clone()),
                            spread_id: self
                                .scene()
                                .spreads
                                .iter()
                                .find(|p| {
                                    p.spread
                                        .pages
                                        .iter()
                                        .any(|pg| pg.self_id.as_deref() == Some(bp.id.as_str()))
                                })
                                .and_then(|p| p.spread.self_id.clone()),
                            bounds: [y, x, y + h, x + w],
                            item_transform: None,
                            page_origin: None,
                            has_image: false,
                            story_id: None,
                        });
                        break;
                    }
                }
                continue;
            }
            let raw = id.raw_id();
            // Engine ADR 1026 — a master's items too, after the pages':
            // their page is the master's page, their transform in its space.
            let candidates = self
                .scene()
                .spreads
                .iter()
                .map(|p| (&p.spread, None))
                .chain(self.scene().master_spreads.values().map(|m| {
                    (
                        &m.spread,
                        m.spread.pages.first().and_then(|pg| pg.self_id.clone()),
                    )
                }));
            for (spread, master_page) in candidates {
                let mut story_id = None;
                let resolved: Option<(paged_model::Bounds, Option<[f32; 6]>, bool)> = match id {
                    ElementId::TextFrame(_) => spread
                        .text_frames
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        .map(|f| {
                            story_id = f.parent_story.clone();
                            (f.bounds, f.item_transform, false)
                        }),
                    ElementId::Rectangle(_) => spread
                        .rectangles
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        // `has_image` drives the editor's Image inspector
                        // (Frame Fitting): a frame "has an image" when it
                        // carries parsed image bytes OR a placed
                        // `image_link` (PlaceImage). The link path lets a
                        // from-scratch placed image surface the Image
                        // context without an IDML-embedded `<Image>`.
                        .map(|f| {
                            (
                                f.bounds,
                                f.item_transform,
                                f.has_image_element || f.image_link.is_some(),
                            )
                        }),
                    ElementId::Oval(_) => spread
                        .ovals
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        // Same image semantics as Rectangle (ovals host
                        // images too); previously hardcoded `false`.
                        .map(|f| {
                            (
                                f.bounds,
                                f.item_transform,
                                f.has_image_element || f.image_link.is_some(),
                            )
                        }),
                    ElementId::Polygon(_) => spread
                        .polygons
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        // Same image semantics as Rectangle (polygons host
                        // images too); previously hardcoded `false`.
                        .map(|f| {
                            (
                                f.bounds,
                                f.item_transform,
                                f.has_image_element || f.image_link.is_some(),
                            )
                        }),
                    ElementId::GraphicLine(_) => spread
                        .graphic_lines
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        .map(|f| (f.bounds, f.item_transform, false)),
                    // A group answers the box InDesign draws around it:
                    // its members' outlines measured in the group's own
                    // space, placed by the group's composed transform, so
                    // a rotated group reads as an oriented box.
                    ElementId::Group(_) => spread
                        .groups
                        .iter()
                        .position(|g| g.self_id.as_deref() == Some(raw))
                        .and_then(|gi| crate::group_box::group_box(spread, gi))
                        .map(|(bounds, transform)| (bounds, transform, false)),
                    // Engine ADR 1039 — an instance's box is its
                    // definition's, oriented by its transform.
                    ElementId::Instance(_) => spread
                        .instances
                        .iter()
                        .find(|f| f.self_id.as_deref() == Some(raw))
                        .map(|f| (f.bounds, Some(f.item_transform), false)),
                    // StoryRange is a property-address, not a
                    // geometric element — its bounds are the host
                    // frame's. The caret/selection-rect surface
                    // (RequestCaretGeometry / RequestSelectionGeometry)
                    // is the right read path for text-range visuals.
                    ElementId::StoryRange { .. } => None,
                    // W3.A1 — Table / TableCell geometry comes from the
                    // retained `cell_rects` on the BuiltPage (the hit
                    // path), not the spread's page-item vecs. No
                    // spread-frame geometry to resolve here.
                    ElementId::Table { .. } | ElementId::TableCell { .. } => None,
                };
                let Some((bounds, item_transform, has_image)) = resolved else {
                    continue;
                };
                if let Some(page) = master_page {
                    out.push(crate::channel::ElementGeometryItem {
                        id: id.clone(),
                        page_id: Some(PageId(page)),
                        spread_id: spread.self_id.clone(),
                        bounds: [bounds.top, bounds.left, bounds.bottom, bounds.right],
                        item_transform,
                        page_origin: Some([0.0, 0.0]),
                        has_image,
                        story_id,
                    });
                    break;
                }
                let built_page = self.host_page(spread, bounds, item_transform);
                // C-23 — an element whose centroid lands on no page is
                // ON THE PASTEBOARD, not absent. This used to `if let`
                // the push away, so the door answered nothing for an
                // element that exists, is grouped and renders.
                out.push(crate::channel::ElementGeometryItem {
                    id: id.clone(),
                    page_id: built_page.map(|bp| bp.id.clone()),
                    spread_id: spread.self_id.clone(),
                    bounds: [bounds.top, bounds.left, bounds.bottom, bounds.right],
                    item_transform: page_space_transform(built_page, item_transform),
                    page_origin: built_page.map(|bp| [bp.spread_origin.0, bp.spread_origin.1]),
                    has_image,
                    story_id,
                });
                break;
            }
            // Engine ADR 1500 — an anchored object is drawn where its
            // marker's line puts it; that box is its geometry.
            if out.last().map(|g| &g.id) != Some(id) {
                if let Some((page, spread_id, rect)) = self.anchored_box(raw) {
                    let [x, y, w, h] = rect;
                    let has_image = matches!(id, ElementId::Rectangle(_));
                    out.push(crate::channel::ElementGeometryItem {
                        id: id.clone(),
                        page_id: Some(page.id.clone()),
                        spread_id,
                        bounds: [y, x, y + h, x + w],
                        item_transform: None,
                        page_origin: None,
                        has_image: has_image && self.anchored_has_image(raw),
                        story_id: None,
                    });
                }
            }
        }
        out
    }

    /// Engine ADR 1500 — the box the build drew anchored object `self_id`
    /// in: its page, that page's spread and `[x, y, w, h]` page-local pt.
    pub(crate) fn anchored_box(
        &self,
        self_id: &str,
    ) -> Option<(&paged_renderer::BuiltPage, Option<String>, [f32; 4])> {
        let (page, b) = self.built().pages.iter().find_map(|bp| {
            bp.anchored_boxes
                .iter()
                .find(|b| b.self_id == self_id)
                .map(|b| (bp, b.rect))
        })?;
        let spread_id = self
            .scene()
            .spreads
            .iter()
            .find(|p| {
                p.spread
                    .pages
                    .iter()
                    .any(|pg| pg.self_id.as_deref() == Some(page.id.as_str()))
            })
            .and_then(|p| p.spread.self_id.clone());
        Some((page, spread_id, b))
    }

    fn anchored_has_image(&self, self_id: &str) -> bool {
        self.scene().stories.iter().any(|s| {
            paged_model::anchored_frame_in(&s.story.paragraphs, self_id)
                .is_some_and(|f| f.image_link.is_some() || f.image_bytes.is_some())
        })
    }

    /// Step 5 — `RequestPathAnchors` accessor. Returns the anchor
    /// list + subpath markers for a single Polygon / Rectangle / Oval
    /// / TextFrame, alongside its page and composed transform.
    /// Rectangles / Ovals declared via `GeometricBounds` only (no
    /// `<PathGeometry>`) come back with an empty `anchors` vector —
    /// callers treat that as "nothing to draw".
    /// v66 (RFI C-69) — a text frame's composed glyphs as outlines in
    /// page space, one run per fill colour (see
    /// [`crate::channel::TextOutlinesResult`]). Built from the export
    /// build's glyph side-channel: each `GlyphRunEntry` names the exact
    /// `FillPath` command that draws the glyph, so the outline is that
    /// command's path through that command's transform — no second font
    /// pass. A glyph is the frame's when the build recorded it as that
    /// frame's text (engine ADR 1503), wherever it was drawn: beside, above
    /// or below another frame's. Overset text and the thread's other frames
    /// are not in it, and the answer says that there are some.
    pub fn text_outlines(
        &self,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::TextOutlinesResult> {
        use crate::channel::{PathAnchorTriple, TextOutlineRun, TextOutlinesResult};
        use crate::element_selection::ElementId;
        use paged_compose::{DisplayCommand, Paint, PathSegment};

        let ElementId::TextFrame(raw) = id else {
            return None;
        };
        let (story, page_self) = self.scene().spreads.iter().find_map(|parsed| {
            let f = parsed
                .spread
                .text_frames
                .iter()
                .find(|f| f.self_id.as_deref() == Some(raw.as_str()))?;
            let aabb = crate::hit::transform_bbox(f.bounds, f.item_transform);
            let (cx, cy) = (
                (aabb.left + aabb.right) * 0.5,
                (aabb.top + aabb.bottom) * 0.5,
            );
            let page = parsed.spread.pages.iter().find(|p| {
                let pb = crate::hit::transform_bbox(p.bounds, p.item_transform);
                cx >= pb.left && cx <= pb.right && cy >= pb.top && cy <= pb.bottom
            })?;
            Some((f.parent_story.clone(), page.self_id.clone()?))
        })?;
        let thread = self
            .scene()
            .spreads
            .iter()
            .flat_map(|s| &s.spread.text_frames)
            .filter(|f| story.is_some() && f.parent_story == story)
            .filter_map(|f| f.self_id.clone())
            .filter(|other| other != raw)
            .map(ElementId::TextFrame)
            .collect();
        let built = self.export_build().ok()?;
        let overset = story
            .as_deref()
            .is_some_and(|id| built.diagnostics.overset_story_ids().contains(id));
        let bp = built.pages.iter().find(|p| p.id.as_str() == page_self)?;
        let table = bp.list.glyph_runs.as_ref()?;
        let mut runs: Vec<TextOutlineRun> = Vec::new();
        let mut skipped = 0u32;
        for entry in &table.entries {
            if entry.owner.as_deref() != Some(raw.as_str()) {
                continue;
            }
            let (rgb, cmyk) = match &entry.paint {
                Paint::Solid(c) => ([c.r, c.g, c.b], None),
                Paint::Cmyk {
                    c, m, y, k, rgb, ..
                } => ([rgb.r, rgb.g, rgb.b], Some([*c, *m, *y, *k])),
                _ => {
                    skipped += 1;
                    continue;
                }
            };
            if entry.is_stroke {
                skipped += 1;
                continue;
            }
            let (path_id, xf) = match bp.list.commands.get(entry.command_index as usize) {
                Some(DisplayCommand::FillPath {
                    path_id, transform, ..
                })
                | Some(DisplayCommand::FillPathBlend {
                    path_id, transform, ..
                }) => (*path_id, *transform),
                _ => {
                    skipped += 1;
                    continue;
                }
            };
            let Some(path) = bp.list.paths.get(path_id) else {
                skipped += 1;
                continue;
            };
            let run = match runs.iter_mut().find(|r| r.rgb == rgb && r.cmyk == cmyk) {
                Some(r) => r,
                None => {
                    runs.push(TextOutlineRun {
                        rgb,
                        cmyk,
                        anchors: Vec::new(),
                        subpath_starts: Vec::new(),
                        glyphs: 0,
                    });
                    runs.last_mut().expect("just pushed")
                }
            };
            run.glyphs += 1;
            let p = |x: f32, y: f32| -> [f32; 2] {
                let (px, py) = xf.apply(x, y);
                [px, py]
            };
            let corner = |q: [f32; 2]| PathAnchorTriple {
                anchor: q,
                left: q,
                right: q,
            };
            let mut start = run.anchors.len();
            for seg in &path.segments {
                match *seg {
                    PathSegment::MoveTo { x, y } => {
                        start = run.anchors.len();
                        run.subpath_starts.push(start as u32);
                        run.anchors.push(corner(p(x, y)));
                    }
                    PathSegment::LineTo { x, y } => run.anchors.push(corner(p(x, y))),
                    PathSegment::QuadTo { cx, cy, x, y } => {
                        // Degree-elevate: c1 = p0 + 2/3 (q - p0), c2 = p + 2/3 (q - p).
                        let Some(last) = run.anchors.last_mut() else {
                            continue;
                        };
                        let p0 = last.anchor;
                        let q = p(cx, cy);
                        let pe = p(x, y);
                        last.right = [
                            p0[0] + 2.0 / 3.0 * (q[0] - p0[0]),
                            p0[1] + 2.0 / 3.0 * (q[1] - p0[1]),
                        ];
                        run.anchors.push(PathAnchorTriple {
                            anchor: pe,
                            left: [
                                pe[0] + 2.0 / 3.0 * (q[0] - pe[0]),
                                pe[1] + 2.0 / 3.0 * (q[1] - pe[1]),
                            ],
                            right: pe,
                        });
                    }
                    PathSegment::CubicTo {
                        cx1,
                        cy1,
                        cx2,
                        cy2,
                        x,
                        y,
                    } => {
                        let Some(last) = run.anchors.last_mut() else {
                            continue;
                        };
                        last.right = p(cx1, cy1);
                        let pe = p(x, y);
                        run.anchors.push(PathAnchorTriple {
                            anchor: pe,
                            left: p(cx2, cy2),
                            right: pe,
                        });
                    }
                    PathSegment::Close => {
                        // A closing anchor that repeats the start folds
                        // into it (its incoming handle moves over).
                        if run.anchors.len() > start + 1 {
                            let first = run.anchors[start].anchor;
                            let last = *run.anchors.last().expect("non-empty");
                            if (last.anchor[0] - first[0]).abs() < 1e-4
                                && (last.anchor[1] - first[1]).abs() < 1e-4
                            {
                                run.anchors.pop();
                                run.anchors[start].left = last.left;
                            }
                        }
                    }
                }
            }
        }
        Some(TextOutlinesResult {
            id: id.clone(),
            page_id: bp.id.clone(),
            runs,
            skipped_glyphs: skipped,
            overset,
            thread,
        })
    }

    pub fn path_anchors(
        &self,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::PathAnchorsResult> {
        use crate::channel::{PathAnchorTriple, PathAnchorsResult};
        use crate::element_selection::ElementId;
        use paged_model::PathAnchor;

        // Resolved per-frame path geometry borrowed from the scene:
        // (bounds, item_transform, anchors, subpath_starts, subpath_open).
        type FramePathGeom<'a> = (
            paged_model::Bounds,
            Option<[f32; 6]>,
            std::borrow::Cow<'a, [PathAnchor]>,
            &'a [usize],
            &'a [bool],
        );
        use std::borrow::Cow;

        let raw = id.raw_id();
        for parsed in &self.scene().spreads {
            let spread = &parsed.spread;
            let resolved: Option<FramePathGeom> = match id {
                ElementId::TextFrame(_) => spread
                    .text_frames
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| {
                        (
                            f.bounds,
                            f.item_transform,
                            Cow::Borrowed(f.anchors.as_slice()),
                            f.subpath_starts.as_slice(),
                            f.subpath_open.as_slice(),
                        )
                    }),
                ElementId::Rectangle(_) => spread
                    .rectangles
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| {
                        (
                            f.bounds,
                            f.item_transform,
                            Cow::Borrowed(f.anchors.as_slice()),
                            f.subpath_starts.as_slice(),
                            f.subpath_open.as_slice(),
                        )
                    }),
                // The model keeps an oval as bounds; its path is the
                // inscribed four-arc ellipse — the outline the renderer
                // draws and the planar arrangement reads.
                ElementId::Oval(_) => spread
                    .ovals
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| {
                        (
                            f.bounds,
                            f.item_transform,
                            Cow::Owned(paged_mutate::apply::oval_anchors(f.bounds)),
                            &[][..],
                            &[false][..],
                        )
                    }),
                ElementId::Polygon(_) => spread
                    .polygons
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| {
                        (
                            f.bounds,
                            f.item_transform,
                            Cow::Borrowed(f.anchors.as_slice()),
                            f.subpath_starts.as_slice(),
                            f.subpath_open.as_slice(),
                        )
                    }),
                ElementId::GraphicLine(_) => spread
                    .graphic_lines
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| {
                        (
                            f.bounds,
                            f.item_transform,
                            Cow::Borrowed(f.anchors.as_slice()),
                            f.subpath_starts.as_slice(),
                            f.subpath_open.as_slice(),
                        )
                    }),
                ElementId::Group(_) | ElementId::Instance(_) => None,
                // StoryRange doesn't carry path anchors.
                ElementId::StoryRange { .. } => None,
                // W3.A1 — tables / cells have no path-anchor array.
                ElementId::Table { .. } | ElementId::TableCell { .. } => None,
            };
            let Some((bounds, item_transform, anchors, subpath_starts, subpath_open)) = resolved
            else {
                continue;
            };
            // C-23 — pageless is an ANSWER, not a miss: a path on the
            // pasteboard reads its anchors in spread space.
            let page = self.host_page(&parsed.spread, bounds, item_transform);
            let anchors_out: Vec<PathAnchorTriple> = anchors
                .iter()
                .map(|a| PathAnchorTriple {
                    anchor: [a.anchor.0, a.anchor.1],
                    left: [a.left.0, a.left.1],
                    right: [a.right.0, a.right.1],
                })
                .collect();
            return Some(PathAnchorsResult {
                id: id.clone(),
                page_id: page.map(|p| p.id.clone()),
                spread_id: parsed.spread.self_id.clone(),
                anchors: anchors_out,
                subpath_starts: subpath_starts.iter().map(|&n| n as u32).collect(),
                subpath_open: subpath_open.to_vec(),
                item_transform: page_space_transform(page, item_transform),
                page_origin: page.map(|bp| [bp.spread_origin.0, bp.spread_origin.1]),
            });
        }
        None
    }

    /// Same as `pages_for_story` but returns page *indices* into
    /// `built().pages`. Convenient for the GPU scene cache which
    /// keys by index. Indices not currently in `page_index` (stale
    /// after a rebuild that removed pages) are skipped.
    /// B-06 — `RequestNearestPathPoint` accessor: closest on-curve
    /// point via the kurbo kernel. `point` is element-local (the
    /// `path_anchors` space).
    pub fn nearest_path_point(
        &self,
        id: &crate::element_selection::ElementId,
        point: [f32; 2],
    ) -> Option<crate::channel::NearestPathPointResult> {
        let table = self.path_anchors(id)?;
        if table.anchors.is_empty() {
            return None;
        }
        let anchors: Vec<paged_model::PathAnchor> = table
            .anchors
            .iter()
            .map(|a| paged_model::PathAnchor {
                anchor: (a.anchor[0], a.anchor[1]),
                left: (a.left[0], a.left[1]),
                right: (a.right[0], a.right[1]),
            })
            .collect();
        let starts: Vec<usize> = table.subpath_starts.iter().map(|s| *s as usize).collect();
        let hit = paged_mutate::kurbo_kernel::nearest_point_on_path(
            &anchors,
            &starts,
            &table.subpath_open,
            (point[0], point[1]),
        )?;
        Some(crate::channel::NearestPathPointResult {
            seg_start: hit.seg_start as u32,
            seg_end: hit.seg_end as u32,
            t: hit.t,
            point: [hit.point.0, hit.point.1],
            distance: hit.distance,
        })
    }

    /// B-22 (v57) — `RequestPlanarRegions` accessor: the faces of the
    /// planar arrangement `ids` forms.
    ///
    /// With `point` (the first id's own space, the one `path_anchors`
    /// answers for it; engine ADR 1504, faces and gaps are in it too) this
    /// answers only the face under it — the Shape Builder hover query,
    /// which costs N point-in-path tests plus one materialisation
    /// instead of a full enumeration. Without it, every face comes back.
    ///
    /// Geometry comes from `paged_mutate::apply::arrangement_paths`, the
    /// very outline the region verbs read, so a face id reported here
    /// addresses exactly the face `pathfinderFaces` will build. Its open
    /// flags give each face its gaps (engine ADR 1395).
    pub fn planar_regions(
        &self,
        ids: &[crate::element_selection::ElementId],
        point: Option<[f32; 2]>,
    ) -> crate::channel::PlanarRegionsResult {
        self.planar_regions_with(ids, point, false)
    }

    /// [`Self::planar_regions`], with the edges when `edges` (engine ADR
    /// 1508; a point query answers one face and lists none).
    pub fn planar_regions_with(
        &self,
        ids: &[crate::element_selection::ElementId],
        point: Option<[f32; 2]>,
        edges: bool,
    ) -> crate::channel::PlanarRegionsResult {
        use crate::channel::{
            PathAnchorTriple, PlanarEdgeWire, PlanarFaceWire, PlanarGapWire, PlanarRegionsResult,
        };

        let refuse = PlanarRegionsResult::refused;
        if ids.is_empty() {
            return refuse("no elements named".to_string());
        }
        let nodes: Vec<_> = ids.iter().map(element_to_node_id).collect();
        let paths = match paged_mutate::apply::arrangement_paths(self.scene(), &nodes) {
            Ok(paths) => paths,
            Err((i, why)) => return refuse(format!("{:?}: {why}", ids[i])),
        };
        let (inputs, open): (Vec<_>, Vec<_>) = paths
            .into_iter()
            .map(|(anchors, starts, open)| ((anchors, starts), open))
            .unzip();
        let triples = |anchors: &[paged_model::PathAnchor]| -> Vec<PathAnchorTriple> {
            anchors
                .iter()
                .map(|a| PathAnchorTriple {
                    anchor: [a.anchor.0, a.anchor.1],
                    left: [a.left.0, a.left.1],
                    right: [a.right.0, a.right.1],
                })
                .collect()
        };
        let to_wire = |face: paged_mutate::planar::PlanarFace| PlanarFaceWire {
            id: face.id,
            signature: face.signature.iter().map(|i| *i as u32).collect(),
            anchors: triples(&face.anchors),
            subpath_starts: face.subpath_starts.iter().map(|s| *s as u32).collect(),
            area: face.area as f32,
            inside: [face.inside.0, face.inside.1],
            edge_ids: face.edge_ids,
            gap_ids: face.gap_ids,
        };
        let gap_wire = |gap: paged_mutate::planar::PlanarGap| PlanarGapWire {
            id: gap.id,
            input: gap.input as u32,
            subpath: gap.subpath as u32,
            from: [gap.from.0, gap.from.1],
            to: [gap.to.0, gap.to.1],
            dangling: gap.dangling,
            edge_ids: gap.edge_ids,
            chord_edge_ids: gap.chord_edge_ids,
            face_ids: gap.face_ids,
        };
        let edge_wire = |edge: paged_mutate::planar::PlanarEdge| PlanarEdgeWire {
            id: edge.id,
            inputs: edge.inputs.iter().map(|i| *i as u32).collect(),
            anchors: triples(&edge.anchors),
            closed: edge.closed,
            drawn: edge.drawn,
            edge_ids: edge.pieces,
            face_ids: edge.face_ids,
        };
        match point {
            Some(p) => match paged_mutate::planar::face_at_point_open(&inputs, &open, (p[0], p[1]))
            {
                Ok(hit) => {
                    let (faces, gaps) = match hit {
                        Some((face, gaps)) => (vec![to_wire(face)], gaps),
                        None => (Vec::new(), Vec::new()),
                    };
                    PlanarRegionsResult {
                        found: true,
                        faces,
                        input_count: ids.len() as u32,
                        // A point query returns one face; it makes no claim
                        // about tiling the union.
                        complete: true,
                        reason: None,
                        gaps: gaps.into_iter().map(gap_wire).collect(),
                        edges: Vec::new(),
                    }
                }
                Err(e) => refuse(e.to_string()),
            },
            None => match paged_mutate::planar::build_arrangement_open(&inputs, &open) {
                Ok(arrangement) => PlanarRegionsResult {
                    edges: if edges {
                        arrangement.edges().into_iter().map(edge_wire).collect()
                    } else {
                        Vec::new()
                    },
                    found: true,
                    complete: arrangement.complete,
                    input_count: arrangement.input_count as u32,
                    faces: arrangement.faces.into_iter().map(to_wire).collect(),
                    reason: None,
                    gaps: arrangement.gaps.into_iter().map(gap_wire).collect(),
                },
                Err(e) => refuse(e.to_string()),
            },
        }
    }

    pub fn page_indices_for_story(&self, story_id: &str) -> Vec<usize> {
        self.pages_for_story(story_id)
            .iter()
            .filter_map(|id| self.page_index.get(id).copied())
            .collect()
    }
}
