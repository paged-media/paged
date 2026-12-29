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

//! Design constraints measured (editor ADR 1233, engine ADR 1533): what a
//! designer means beside what the page stores, kept in the document's label
//! [`LABEL`]. A constraint is validated, never solved: the answer says
//! whether it holds, what was measured, on which boxes, and the fix that
//! would make it hold. Nothing here changes the document.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::channel::{BindingEdgeWire, PageSummary};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// The document label the constraints live in: `{ v, data: { constraints } }`.
pub const LABEL: &str = "x-paged:constraints";
/// Below it an alignment or a spacing holds, in points.
const TOLERANCE_PT: f32 = 0.5;
/// How many a document keeps.
const MOST: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "kebab-case")]
pub enum ConstraintKind {
    Align,
    EqualSpacing,
    MaxLines,
    MinGap,
    Fits,
    Margin,
}

/// What an alignment lines its members up on; `baseline` is the baseline of
/// each text frame's first line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ConstraintEdge {
    Left,
    Right,
    Top,
    Bottom,
    CenterX,
    CenterY,
    Baseline,
}

/// The page margin an edge is held to; `outer` and `inner` follow the
/// page's side of the spine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ConstraintMargin {
    Outer,
    Inner,
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ConstraintAxis {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
struct Params {
    edge: Option<ConstraintEdge>,
    margin: Option<ConstraintMargin>,
    axis: Option<ConstraintAxis>,
    lines: Option<u32>,
    gap: Option<f32>,
    tolerance: Option<f32>,
}

/// One constraint. The first member of an alignment is its key object.
#[derive(Debug, Clone, PartialEq, Deserialize)]
struct Constraint {
    id: String,
    kind: ConstraintKind,
    members: Vec<ElementId>,
    #[serde(default)]
    params: Params,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ConstraintStatus {
    Holds,
    Broken,
    /// It could not be measured: `reason` says why.
    Unknown,
}

/// Why a constraint could not be measured.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "kebab-case")]
pub enum UnmeasuredReason {
    /// A member is gone from the document.
    MissingMember,
    /// A member stands on no page.
    NoPage,
    DifferentPages,
    /// It asks about text and a member is no text frame.
    NotText,
    /// A text frame with no line set in it has no baseline.
    NoLines,
}

/// What was measured, in points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "kebab-case", tag = "kind")]
pub enum ConstraintMeasure {
    /// Where the first member's edge is on its page, how far each member is
    /// from it, and the furthest.
    Align {
        edge: ConstraintEdge,
        at: f32,
        offsets: Vec<f32>,
        worst: f32,
    },
    /// The gaps in order; `target` would make them equal.
    EqualSpacing {
        gaps: Vec<f32>,
        min: f32,
        max: f32,
        target: f32,
    },
    MinGap {
        gap: f32,
        required: f32,
        axis: ConstraintAxis,
    },
    MaxLines {
        lines: u32,
        max: u32,
        overset: bool,
    },
    Fits {
        overset: bool,
    },
    /// How far each member's edge is from the margin on `side`.
    Margin {
        margin: ConstraintMargin,
        side: ConstraintMargin,
        offsets: Vec<f32>,
        worst: f32,
    },
}

/// An upright box on its page: `[x, y, width, height]`, in points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ConstraintBox {
    pub page_id: String,
    #[serde(rename = "box")]
    pub rect: [f32; 4],
}

/// One member moved by a fix, and where it would land.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ConstraintMove {
    pub member: ElementId,
    pub dx: f32,
    pub dy: f32,
    pub ghost: ConstraintBox,
}

/// What would make a constraint hold.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "kebab-case", tag = "kind")]
pub enum ConstraintFix {
    /// Move these, as one step.
    Move { moves: Vec<ConstraintMove> },
    /// Make the text frame larger.
    ExpandFrame { member: ElementId },
    /// Other words or other type: a person's call.
    EditText { member: ElementId },
}

/// One constraint, measured.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct ConstraintResult {
    pub id: String,
    pub kind: ConstraintKind,
    /// The name a person gave it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub label: Option<String>,
    pub members: Vec<ElementId>,
    pub status: ConstraintStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub reason: Option<UnmeasuredReason>,
    pub measure: Option<ConstraintMeasure>,
    /// The members' boxes, in their order; none for one that has none.
    pub boxes: Vec<Option<ConstraintBox>>,
    pub fix: Option<ConstraintFix>,
}

/// What a measurement knows of one member.
struct Member {
    page: String,
    rect: [f32; 4],
    /// Its lines, and the first one's baseline.
    lines: u32,
    baseline: Option<f32>,
    overset: bool,
}

fn round(v: f32) -> f32 {
    // Adding zero turns -0 into 0.
    (v * 100.0).round() / 100.0 + 0.0
}

/// A constraint as the label has it, when it can be one: a record of
/// another shape is left out, never repaired into something else.
fn read(value: &serde_json::Value) -> Option<Constraint> {
    use ConstraintKind::*;
    let mut c: Constraint = serde_json::from_value(value.clone()).ok()?;
    let p = &c.params;
    let positive = |v: Option<f32>| v.is_none_or(|v| v.is_finite() && v >= 0.0);
    let n = c.members.len();
    let complete = match c.kind {
        Align => (2..=64).contains(&n) && p.edge.is_some(),
        EqualSpacing => (3..=64).contains(&n) && p.axis.is_some(),
        MinGap => n == 2 && p.gap.is_some(),
        MaxLines => n == 1 && p.lines.is_some_and(|l| l > 0),
        Fits => n == 1,
        Margin => (1..=64).contains(&n) && p.margin.is_some(),
    };
    c.label = c
        .label
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty());
    (complete && !c.id.is_empty() && positive(p.gap) && positive(p.tolerance)).then_some(c)
}

/// The document's constraints: none when it has no label, or one that
/// cannot be read.
fn stored(model: &CanvasModel) -> Vec<Constraint> {
    let labels = &model.scene().designmap.labels;
    let label = labels.iter().find(|(key, _)| key == LABEL);
    let value: serde_json::Value = label
        .and_then(|(_, json)| serde_json::from_str(json).ok())
        .unwrap_or_default();
    let mut out: Vec<Constraint> = Vec::new();
    for c in value["data"]["constraints"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let Some(c) = read(c) else { continue };
        if out.len() < MOST && !out.iter().any(|o| o.id == c.id) {
            out.push(c);
        }
    }
    out
}

/// Measure the document's constraints, in their order; `ids` keeps those.
pub(crate) fn measure(model: &CanvasModel, ids: Option<&[String]>) -> Vec<ConstraintResult> {
    let mut constraints = stored(model);
    if let Some(ids) = ids {
        constraints.retain(|c| ids.contains(&c.id));
    }
    if constraints.is_empty() {
        return Vec::new();
    }
    let pages: HashMap<String, PageSummary> = model
        .pages()
        .into_iter()
        .map(|p| (p.self_id.clone(), p))
        .collect();
    constraints
        .into_iter()
        .map(|c| {
            let facts: Vec<Result<Member, UnmeasuredReason>> =
                c.members.iter().map(|id| member(model, id)).collect();
            evaluate(c, facts, &pages)
        })
        .collect()
}

fn member(model: &CanvasModel, id: &ElementId) -> Result<Member, UnmeasuredReason> {
    let geometry = model.element_geometry(std::slice::from_ref(id));
    let g = geometry.first().ok_or(UnmeasuredReason::MissingMember)?;
    let page = g.page_id.as_ref().ok_or(UnmeasuredReason::NoPage)?;
    let [top, left, bottom, right] = g.bounds;
    let [a, b, c, d, e, f] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for (x, y) in [(left, top), (right, top), (right, bottom), (left, bottom)] {
        for (i, v) in [a * x + c * y + e, b * x + d * y + f]
            .into_iter()
            .enumerate()
        {
            lo[i] = lo[i].min(v);
            hi[i] = hi[i].max(v);
        }
    }
    let mut out = Member {
        page: page.as_str().to_string(),
        rect: [lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]].map(round),
        lines: 0,
        baseline: None,
        overset: false,
    };
    if let (ElementId::TextFrame(frame), Some(story)) = (id, &g.story_id) {
        let built = model.built();
        out.overset = built.diagnostics.overset_story_ids().contains(story);
        for line in crate::geometry::stream_lines(built, story, &None) {
            if line.frame_id.as_deref() == Some(frame) {
                out.lines += 1;
                let y = line.baseline_y_pt;
                out.baseline = Some(out.baseline.map_or(y, |b| b.min(y)));
            }
        }
    }
    Ok(out)
}

/// `edge` of a box; a baseline is no edge of one.
fn edge_of([x, y, w, h]: [f32; 4], edge: ConstraintEdge) -> Option<f32> {
    use ConstraintEdge::*;
    Some(match edge {
        Left => x,
        Right => x + w,
        CenterX => x + w / 2.0,
        Top => y,
        Bottom => y + h,
        CenterY => y + h / 2.0,
        Baseline => return None,
    })
}

/// The side of `page` a margin is on.
fn side_of(margin: ConstraintMargin, page: &PageSummary) -> ConstraintMargin {
    use ConstraintMargin::*;
    let verso = page.binding_edge == Some(BindingEdgeWire::Right);
    match margin {
        Outer if verso => Left,
        Outer => Right,
        Inner if verso => Right,
        Inner => Left,
        side => side,
    }
}

fn evaluate(
    c: Constraint,
    facts: Vec<Result<Member, UnmeasuredReason>>,
    pages: &HashMap<String, PageSummary>,
) -> ConstraintResult {
    let boxes = facts
        .iter()
        .map(|f| {
            let f = f.as_ref().ok()?;
            Some(ConstraintBox {
                page_id: f.page.clone(),
                rect: f.rect,
            })
        })
        .collect();
    let measured = facts
        .into_iter()
        .collect::<Result<Vec<Member>, _>>()
        .and_then(|members| judge(&c, &members, pages));
    let (status, reason, measure, fix) = match measured {
        Err(why) => (ConstraintStatus::Unknown, Some(why), None, None),
        Ok((measure, None)) => (ConstraintStatus::Holds, None, Some(measure), None),
        Ok((measure, fix)) => (ConstraintStatus::Broken, None, Some(measure), fix),
    };
    ConstraintResult {
        id: c.id,
        kind: c.kind,
        label: c.label,
        members: c.members,
        status,
        reason,
        measure,
        boxes,
        fix,
    }
}

/// What `c` measures on its members, and the fix when it does not hold.
fn judge(
    c: &Constraint,
    members: &[Member],
    pages: &HashMap<String, PageSummary>,
) -> Result<(ConstraintMeasure, Option<ConstraintFix>), UnmeasuredReason> {
    use ConstraintAxis::{Horizontal, Vertical};
    let p = &c.params;
    let tolerance = p.tolerance.unwrap_or(TOLERANCE_PT);
    // Member `i` moved by `by` along `axis`.
    let shift = |i: usize, axis: ConstraintAxis, by: f32| {
        let (dx, dy) = if axis == Horizontal {
            (by, 0.0)
        } else {
            (0.0, by)
        };
        let [x, y, w, h] = members[i].rect;
        ConstraintMove {
            member: c.members[i].clone(),
            dx,
            dy,
            ghost: ConstraintBox {
                page_id: members[i].page.clone(),
                rect: [round(x + dx), round(y + dy), w, h],
            },
        }
    };
    let moved = |moves: Vec<ConstraintMove>| Some(ConstraintFix::Move { moves });
    let one_page = || {
        let same = members.iter().all(|m| m.page == members[0].page);
        same.then_some(()).ok_or(UnmeasuredReason::DifferentPages)
    };
    let text = |i: usize| match &c.members[i] {
        ElementId::TextFrame(_) => Ok(&members[i]),
        _ => Err(UnmeasuredReason::NotText),
    };
    let worst = |offsets: &[f32]| offsets.iter().fold(0f32, |m, v| m.max(v.abs()));
    Ok(match c.kind {
        ConstraintKind::Align => {
            let edge = p.edge.unwrap_or(ConstraintEdge::Left);
            let values = (0..members.len())
                .map(|i| match edge_of(members[i].rect, edge) {
                    Some(v) => Ok(v),
                    None => text(i)?.baseline.ok_or(UnmeasuredReason::NoLines),
                })
                .collect::<Result<Vec<f32>, _>>()?;
            let offsets: Vec<f32> = values.iter().map(|v| round(v - values[0])).collect();
            let worst = worst(&offsets);
            use ConstraintEdge::{CenterX, Left, Right};
            let axis = match edge {
                Left | Right | CenterX => Horizontal,
                _ => Vertical,
            };
            let off = offsets.iter().enumerate();
            let moves = off
                .filter(|(_, by)| by.abs() > tolerance)
                .map(|(i, by)| shift(i, axis, round(-by)))
                .collect();
            let fix = if worst > tolerance {
                moved(moves)
            } else {
                None
            };
            let measure = ConstraintMeasure::Align {
                edge,
                at: round(values[0]),
                offsets,
                worst,
            };
            (measure, fix)
        }
        ConstraintKind::EqualSpacing => {
            one_page()?;
            let axis = p.axis.unwrap_or(Horizontal);
            let (at, size) = if axis == Horizontal { (0, 2) } else { (1, 3) };
            let start = |i: usize| members[i].rect[at];
            let end = |i: usize| members[i].rect[at] + members[i].rect[size];
            let mut order: Vec<usize> = (0..members.len()).collect();
            order.sort_by(|a, b| start(*a).total_cmp(&start(*b)));
            let gaps: Vec<f32> = order
                .windows(2)
                .map(|w| round(start(w[1]) - end(w[0])))
                .collect();
            let min = gaps.iter().copied().fold(f32::MAX, f32::min);
            let max = gaps.iter().copied().fold(f32::MIN, f32::max);
            let (first, last) = (order[0], order[order.len() - 1]);
            let filled: f32 = order.iter().map(|i| members[*i].rect[size]).sum();
            let target = round((end(last) - start(first) - filled) / gaps.len() as f32);
            let mut fix = None;
            if max - min > tolerance {
                let mut moves = Vec::new();
                let mut next = end(first) + target;
                for &i in &order[1..order.len() - 1] {
                    let by = round(next - start(i));
                    if by.abs() > tolerance / 2.0 {
                        moves.push(shift(i, axis, by));
                    }
                    next += members[i].rect[size] + target;
                }
                fix = moved(moves);
            }
            let measure = ConstraintMeasure::EqualSpacing {
                gaps,
                min,
                max,
                target,
            };
            (measure, fix)
        }
        ConstraintKind::MinGap => {
            one_page()?;
            let [ax, ay, aw, ah] = members[0].rect;
            let [bx, by, bw, bh] = members[1].rect;
            let (right, left) = (bx - (ax + aw), ax - (bx + bw));
            let (below, above) = (by - (ay + ah), ay - (by + bh));
            let (dx, dy) = (right.max(left), below.max(above));
            let (axis, gap, onward) = if dx >= dy {
                (Horizontal, round(dx), right >= left)
            } else {
                (Vertical, round(dy), below >= above)
            };
            let required = p.gap.unwrap_or(0.0);
            let short = round(required - gap);
            let by = if onward { short } else { -short };
            let fix = if gap < required - tolerance {
                moved(vec![shift(1, axis, by)])
            } else {
                None
            };
            let measure = ConstraintMeasure::MinGap {
                gap,
                required,
                axis,
            };
            (measure, fix)
        }
        ConstraintKind::MaxLines => {
            let frame = text(0)?;
            let (lines, max, overset) = (frame.lines, p.lines.unwrap_or(1), frame.overset);
            let member = c.members[0].clone();
            let broken = lines > max || overset;
            let fix = broken.then_some(ConstraintFix::EditText { member });
            let measure = ConstraintMeasure::MaxLines {
                lines,
                max,
                overset,
            };
            (measure, fix)
        }
        ConstraintKind::Fits => {
            let overset = text(0)?.overset;
            let member = c.members[0].clone();
            let fix = overset.then_some(ConstraintFix::ExpandFrame { member });
            (ConstraintMeasure::Fits { overset }, fix)
        }
        ConstraintKind::Margin => {
            use ConstraintMargin::*;
            let margin = p.margin.unwrap_or(Outer);
            let mut side = margin;
            let mut offsets = Vec::new();
            let mut moves = Vec::new();
            for (i, m) in members.iter().enumerate() {
                let page = pages.get(&m.page).ok_or(UnmeasuredReason::NoPage)?;
                side = side_of(margin, page);
                let [x, y, w, h] = m.rect;
                let [width, height] = page.size_pt;
                let (axis, off) = match side {
                    Left | Inner => (Horizontal, x - page.margin_left_pt),
                    Right | Outer => (Horizontal, x + w - (width - page.margin_right_pt)),
                    Top => (Vertical, y - page.margin_top_pt),
                    Bottom => (Vertical, y + h - (height - page.margin_bottom_pt)),
                };
                let off = round(off);
                offsets.push(off);
                if off.abs() > tolerance {
                    moves.push(shift(i, axis, round(-off)));
                }
            }
            let worst = worst(&offsets);
            let fix = if worst > tolerance {
                moved(moves)
            } else {
                None
            };
            let measure = ConstraintMeasure::Margin {
                margin,
                side,
                offsets,
                worst,
            };
            (measure, fix)
        }
    })
}
