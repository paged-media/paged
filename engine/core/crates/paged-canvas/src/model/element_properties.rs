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

//! The property read of one element.

use super::page_item_entries::*;
use super::*;

impl CanvasModel {
    pub fn element_properties(
        &self,
        id: &crate::element_selection::ElementId,
    ) -> Option<crate::channel::ElementProperties> {
        use crate::channel::{ElementProperties, PropertyEntry};
        use crate::element_selection::ElementId;
        use paged_mutate::{PropertyPath, Value};

        // SDK Phase 3 — StoryRange snapshot. Story lives in
        // `self.scene.stories`, not in spreads, so this branch
        // returns early before the spread loop below.
        if let ElementId::StoryRange {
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
                false,
            );
        }
        // W3.A1 — tables / cells likewise live in stories, not spreads.
        if let ElementId::Table { story_id, table_id } = id {
            return self.table_properties(story_id, table_id, id);
        }
        if let ElementId::TableCell {
            story_id,
            table_id,
            row,
            col,
        } = id
        {
            return self.cell_properties(story_id, table_id, *row, *col, id);
        }

        // W1.16 — an anchored frame is addressed by its own page-item
        // id, but it lives in a story's run (not the spread page-item
        // vecs), so resolve it here before the spread loop. The
        // `AnchoredObjectSetting` read entries surface its placement.
        if matches!(
            id,
            ElementId::TextFrame(_) | ElementId::Rectangle(_) | ElementId::Group(_)
        ) {
            if let Some(props) = self.anchored_frame_properties(id) {
                return Some(props);
            }
            // Fall through: a non-anchored TextFrame / Rectangle / Group
            // resolves against the spreads below as usual.
        }

        let raw = id.raw_id();
        // R1 (PAR-4) — a master's items are read like a page's: the
        // query lists them (`master:<id> > <kind>:<id>`), `OnMaster`
        // writes them, and ids are document-unique, so the masters are
        // walked after the page spreads.
        let spreads = self
            .scene
            .spreads
            .iter()
            .map(|p| &p.spread)
            .chain(self.scene.master_spreads.values().map(|m| &m.spread));
        for spread in spreads {
            let entries: Option<Vec<PropertyEntry>> = match id {
                ElementId::TextFrame(_) => spread
                    .text_frames
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| text_frame_entries(f, spread, raw)),
                ElementId::Rectangle(_) => spread
                    .rectangles
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(|f| rectangle_entries(f, spread, raw)),
                // W1.20 (groups v2) — a Group surfaces its own
                // `ItemTransform` (what `SetGroupTransform` writes) plus
                // its content's union AABB in spread space (so the
                // inspector/layers panel can show the group's extent and
                // pivot transform gestures). Per-member properties are
                // read by selecting the members themselves.
                ElementId::Group(_) => spread
                    .groups
                    .iter()
                    .position(|g| g.self_id.as_deref() == Some(raw))
                    .map(|gi| group_entries(spread, gi, raw)),
                // Engine ADR 1039 — a symbol instance: its box (the
                // definition's), its transform and the overrides it carries.
                ElementId::Instance(_) => spread
                    .instances
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                    .map(instance_entries),
                // Punch-list (rides v35) — Polygon / GraphicLine surface
                // the stroke property set so the closed-path
                // join/miter/alignment mutations (now apply-wired for all
                // path kinds) read back.
                ElementId::Polygon(_) => spread
                    .polygons
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                    .map(|p| polygon_entries(p, spread, raw)),
                ElementId::GraphicLine(_) => spread
                    .graphic_lines
                    .iter()
                    .find(|l| l.self_id.as_deref() == Some(raw))
                    .map(|l| graphic_line_entries(l, spread, raw)),
                // C-18 / E-1 — an `<Oval>` had NO descriptor arm at all
                // before this (it fell through to `_ => None`, so an oval
                // answered zero properties despite carrying apply arms
                // for most of the paint set — see the read/write audit
                // note below). It gets one now, carrying the geometry
                // pair plus the corner slots the C-18 write arms accept.
                //
                // Deliberately NOT extended to the rest of the oval's
                // paint set in this pass: that asymmetry is REPORTED, not
                // silently fixed, so the decision stays visible.
                ElementId::Oval(_) => spread
                    .ovals
                    .iter()
                    .find(|o| o.self_id.as_deref() == Some(raw))
                    .map(|o| oval_entries(o, spread, raw)),
                _ => None,
            };
            if let Some(mut entries) = entries {
                // Plugin-metadata carrier (protocol v33) — surface the
                // item's reserved-namespace Label entries. Vendor
                // (non-`x-paged:`) labels stay engine-internal.
                if let Some(labels) = spread.labels.get(raw) {
                    for (key, value) in labels {
                        if key.starts_with("x-paged:") {
                            entries.push(PropertyEntry {
                                path: PropertyPath::PluginMetadata,
                                value: Some(Value::PluginMetadata {
                                    key: key.clone(),
                                    value: Some(value.clone()),
                                    caller: None,
                                    prev: None,
                                }),
                            });
                        }
                    }
                }
                let kind = id.kind_label().to_string();
                let name = None; // TextFrame/Rectangle don't carry a Name attr today.
                return Some(ElementProperties {
                    id: id.clone(),
                    kind,
                    name,
                    entries,
                });
            }
        }
        None
    }
}
