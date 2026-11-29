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

//! Path editing: the Pathfinder operations, point edits, open/close/join and
//! the outline, offset and simplify commands.

use super::*;

impl CanvasModel {
    pub(super) fn translate_paths(&self, mutation: &Mutation) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        match mutation {
            Mutation::PathfinderBoolean { kept, others, kind } => {
                let kept_node = path_node_id_for(kept)?;
                let other_nodes: Vec<NodeId> = others
                    .iter()
                    .map(path_node_id_for)
                    .collect::<Option<Vec<_>>>()?;
                Some(Operation::PathfinderBoolean {
                    kept: kept_node,
                    others: other_nodes,
                    op_kind: *kind,
                })
            }
            // B-22 (v57) — the region Pathfinder row. Every verb takes
            // the SAME payload (`elementIds`, top-to-bottom) and differs
            // only in the verb it hands the apply layer, so the six map
            // through one helper. Ovals are accepted as inputs (the
            // arrangement falls back to their bounds rectangle, exactly
            // as `pathfinderBoolean` does) even though they cannot carry
            // a result — the apply layer replaces them instead.
            Mutation::PathfinderDivide { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Divide)
            }
            Mutation::PathfinderTrim { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Trim)
            }
            Mutation::PathfinderMerge { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Merge)
            }
            Mutation::PathfinderCrop { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Crop)
            }
            Mutation::PathfinderOutline { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::Outline)
            }
            Mutation::PathfinderMinusBack { element_ids } => {
                region_op(element_ids, paged_mutate::PathfinderRegionVerb::MinusBack)
            }
            Mutation::PathfinderFaces {
                element_ids,
                faces,
                mode,
            } => Some(Operation::PathfinderFaces {
                elements: element_ids.iter().map(element_to_node_id).collect(),
                faces: faces.clone(),
                mode: *mode,
            }),
            Mutation::PathPointInsert {
                element_id,
                index,
                anchor,
                prev_subpath_starts,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointInsert,
                value: Value::PathPointInsert {
                    index: *index as usize,
                    anchor: *anchor,
                    prev_subpath_starts: prev_subpath_starts
                        .as_ref()
                        .map(|v| v.iter().map(|&n| n as usize).collect()),
                },
            }),
            Mutation::PathPointRemove { element_id, index } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointRemove,
                value: Value::PathPointRemove {
                    index: *index as usize,
                    prev_subpath_starts: None,
                },
            }),
            Mutation::PathOpenAt { element_id, index } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathOpenAt,
                value: Value::PathOpenAt {
                    index: *index as usize,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::OutlineStroke {
                element_id,
                width,
                cap,
                join,
                miter_limit,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::OutlineStroke,
                value: Value::OutlineStroke {
                    width: *width,
                    cap: cap.clone(),
                    join: join.clone(),
                    miter_limit: *miter_limit,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::OffsetPath {
                element_id,
                delta,
                join,
                miter_limit,
                side,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::OffsetPath,
                value: Value::OffsetPath {
                    delta: *delta,
                    join: join.clone(),
                    miter_limit: *miter_limit,
                    side: side.clone(),
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            Mutation::SimplifyPath {
                element_id,
                tolerance,
                corner_angle,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::SimplifyPath,
                value: Value::SimplifyPath {
                    tolerance: *tolerance,
                    corner_angle: *corner_angle,
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            // v56 (Wave B) — close an open subpath; the inverse
            // gesture of PathOpenAt. `subpath: None` = the default
            // (single/last open contour).
            Mutation::ClosePath {
                element_id,
                subpath,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::ClosePath,
                value: Value::ClosePath {
                    subpath: subpath.map(|n| n as usize),
                    prev_anchors: None,
                    prev_subpath_starts: None,
                    prev_subpath_open: None,
                },
            }),
            // v56 (Wave B) — weld two open path elements; rides the
            // PathfinderBoolean-style multi-node Operation (the apply
            // layer removes `other` and the Batch inverse restores it).
            Mutation::JoinPaths {
                element_id,
                other_id,
            } => Some(Operation::JoinPaths {
                kept: path_node_id_for(element_id)?,
                other: path_node_id_for(other_id)?,
            }),
            Mutation::PathPointCurveType {
                element_id,
                index,
                smooth,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::PathPointCurveType,
                value: Value::PathPointCurveType {
                    index: *index as usize,
                    smooth: *smooth,
                    prev: None,
                },
            }),
            Mutation::PathPointSet {
                element_id,
                index,
                role,
                position,
            } => Some(Operation::SetProperty {
                node: path_node_id_for(element_id)?,
                path: PropertyPath::FramePathPoint,
                value: Value::PathPoint {
                    address: paged_mutate::PathPointAddress {
                        index: *index as usize,
                        role: *role,
                    },
                    position: *position,
                },
            }),
            _ => None,
        }
    }
}

/// Track J fan-out — map an `ElementId` carried on the wire to the
/// matching `paged_mutate::NodeId` for the apply layer. Ovals + Groups
/// don't carry editable PathPointArrays so they translate to `None`
/// and the calling Mutation falls through to the non-frame handler.
fn path_node_id_for(id: &crate::element_selection::ElementId) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    use paged_mutate::NodeId;
    match id {
        ElementId::Polygon(s) => Some(NodeId::Polygon(s.clone())),
        ElementId::TextFrame(s) => Some(NodeId::TextFrame(s.clone())),
        ElementId::Rectangle(s) => Some(NodeId::Rectangle(s.clone())),
        ElementId::GraphicLine(s) => Some(NodeId::GraphicLine(s.clone())),
        // Path-bearing only — Oval / Group / StoryRange / Table /
        // TableCell have no `<PathPointArray>`, so the path-edit
        // gestures never target them.
        ElementId::Oval(_)
        | ElementId::Group(_)
        | ElementId::Instance(_)
        | ElementId::StoryRange { .. }
        | ElementId::Table { .. }
        | ElementId::TableCell { .. } => None,
    }
}

/// B-22 (v57) — the shared translation for the six region-Pathfinder
/// mutations: they differ only in the verb.
fn region_op(
    element_ids: &[crate::element_selection::ElementId],
    verb: paged_mutate::PathfinderRegionVerb,
) -> Option<paged_mutate::Operation> {
    Some(paged_mutate::Operation::PathfinderRegion {
        elements: element_ids.iter().map(element_to_node_id).collect(),
        verb,
    })
}
