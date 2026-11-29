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

//! Payloads of the paint operations: swatches, gradients, patterns, mesh fills, colour groups.

use super::*;

/// Wire-format description of a colour swatch (`<Color>`), mirroring
/// the editable fields of `paged_model::ColorEntry` with primitive,
/// `Deserialize`-able types (the AST `ColorEntry` is `Serialize`-only).
/// Carried by the swatch-collection mutations so create / edit /
/// delete-undo are lossless. `space` / `model` / `alternate_space` are
/// the IDML attribute strings (`ColorSpace::as_attr` etc.).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SwatchSpec {
    /// IDML `Self` id. `None` on create ⇒ the apply layer assigns a
    /// deterministic non-colliding `Color/u<n>`.
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Space` attribute: `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`.
    pub space: String,
    /// Channel values in `space` (4 for CMYK, 3 for RGB/Lab, 1 for Gray).
    pub value: Vec<f32>,
    /// `Model`: `"Process"` (default) | `"Spot"`.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub alternate_space: Option<String>,
    #[serde(default)]
    pub alternate_value: Vec<f32>,
    #[serde(default)]
    pub tint: Option<f32>,
    #[serde(default)]
    pub alpha: Option<f32>,
    /// Engine ADR 1041 — a PATTERN swatch: when set, the swatch is the
    /// pattern (`space` and `value` are ignored, `""` and `[]` will do)
    /// and lives under a `Pattern/…` id (`Pattern/u<n>` when `selfId` is
    /// absent). A frame shows it by naming the id as its fill or stroke.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<PatternSpec>,
    /// Engine ADR 1056 — the theme slot (and DrawingML transforms) the
    /// swatch follows: a theme change recolours it. `value` stays the colour
    /// it shows until then. Honoured by `createSwatch`; `editSwatch` leaves
    /// a swatch's reference alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme_ref: Option<ThemeRefSpec>,
}

/// Engine ADR 1056 — the slot a swatch follows, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeRefSpec {
    /// One of `dk1` … `folHlink`.
    pub slot: String,
    /// The transforms after the slot, in order: `["lumMod", 60000]`.
    #[serde(default)]
    pub transforms: Vec<(String, i32)>,
}

/// One stop of a gradient on the wire. Mirrors `GradientStopRef`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientStopSpec {
    /// `Color/<id>` reference for this stop.
    pub stop_color: String,
    /// 0..=100 position along the ramp.
    pub location_pct: f32,
    /// 0..=100 midpoint to the next stop; `None` ⇒ linear (50).
    #[serde(default)]
    pub midpoint_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's opacity, 0..=100; `None` ⇒ 100.
    /// Clamped to the range on apply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's own colour instead of a swatch.
    /// When set it wins over `stop_color`, which may then be `""`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<StopColorSpec>,
}

/// Engine ADR 1041 — a pattern swatch on the wire, the mirror of
/// `paged_model::PatternEntry`: the tile rectangle `0..width × 0..height`
/// in pattern units, its items (paths in the same space), the lattice and
/// the placement. Carried by `SwatchSpec::pattern`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternSpec {
    pub width: f32,
    pub height: f32,
    pub items: Vec<PatternItemSpec>,
    /// `"Grid"` (default) | `"BrickByRow"` | `"BrickByColumn"` |
    /// `"HexByColumn"` | `"HexByRow"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tile_type: Option<String>,
    /// A brick row's (column's) shift as a fraction of the pitch, 0..1;
    /// absent is 0.5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brick_offset: Option<f32>,
    /// Extra space between columns / rows; negative overlaps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_spacing: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_spacing: Option<f32>,
    /// `"LeftInFront"` (default) | `"RightInFront"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_overlap: Option<String>,
    /// `"TopInFront"` (default) | `"BottomInFront"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_overlap: Option<String>,
    /// Placement on the frame's box: offset `[x, y]`, scale `[sx, sy]`,
    /// rotation in degrees (clockwise on the page).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation_deg: Option<f32>,
}

/// One path of a pattern tile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternItemSpec {
    pub anchors: Vec<PathAnchorSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subpath_starts: Vec<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subpath_open: Vec<bool>,
    /// `"NonZero"` (default) | `"EvenOdd"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<PatternColorSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<PatternColorSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_weight: Option<f32>,
}

/// A pattern item's colour: a palette swatch (`swatch`), or its own
/// colour (`space` + `value`, as a swatch's).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternColorSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swatch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub value: Vec<f32>,
}

impl PatternColorSpec {
    fn to_model(&self) -> Result<paged_model::PatternColor, String> {
        if let Some(id) = &self.swatch {
            if id.starts_with(paged_model::PATTERN_ID_PREFIX) {
                return Err("a pattern item's colour is not a pattern".to_string());
            }
            return Ok(paged_model::PatternColor::Swatch(id.clone()));
        }
        let space = self.space.as_deref().unwrap_or("");
        let c = MeshColorSpec {
            space: space.to_string(),
            value: self.value.clone(),
            opacity_pct: None,
        }
        .to_model()?;
        Ok(paged_model::PatternColor::Inline(
            paged_model::InlineStopColor {
                space: c.space,
                value: c.value,
            },
        ))
    }

    fn from_model(c: &paged_model::PatternColor) -> Self {
        match c {
            paged_model::PatternColor::Swatch(id) => PatternColorSpec {
                swatch: Some(id.clone()),
                space: None,
                value: Vec::new(),
            },
            paged_model::PatternColor::Inline(c) => PatternColorSpec {
                swatch: None,
                space: Some(c.space.as_attr().to_string()),
                value: c.value.clone(),
            },
        }
    }
}

impl PatternSpec {
    /// The model's pattern under `self_id` (and `name`), or why the spec
    /// is not one: a tile that is not positive and finite, a non-finite
    /// point, an unknown tile type, overlap or fill rule, a colour of an
    /// unknown space or the wrong channel count.
    pub fn to_model(
        &self,
        self_id: String,
        name: Option<String>,
    ) -> Result<paged_model::PatternEntry, String> {
        use paged_model::{HorizontalOverlap, PatternTileKind, VerticalOverlap};
        let finite = |v: f32, what: &str| -> Result<f32, String> {
            if v.is_finite() {
                Ok(v)
            } else {
                Err(format!("a pattern's {what} is finite, not {v}"))
            }
        };
        if !(self.width.is_finite() && self.height.is_finite())
            || self.width <= 0.0
            || self.height <= 0.0
        {
            return Err(format!(
                "a pattern tile is positive and finite, not {} × {}",
                self.width, self.height
            ));
        }
        let kind = match self.tile_type.as_deref() {
            None => PatternTileKind::Grid,
            Some(t) => PatternTileKind::parse(t).ok_or_else(|| {
                format!(
                    "a tile type is Grid, BrickByRow, BrickByColumn, HexByColumn or HexByRow, not {t:?}"
                )
            })?,
        };
        let h_overlap = match self.h_overlap.as_deref() {
            None | Some("") | Some("LeftInFront") => HorizontalOverlap::LeftInFront,
            Some("RightInFront") => HorizontalOverlap::RightInFront,
            Some(o) => {
                return Err(format!(
                    "a horizontal overlap is LeftInFront or RightInFront, not {o:?}"
                ))
            }
        };
        let v_overlap = match self.v_overlap.as_deref() {
            None | Some("") | Some("TopInFront") => VerticalOverlap::TopInFront,
            Some("BottomInFront") => VerticalOverlap::BottomInFront,
            Some(o) => {
                return Err(format!(
                    "a vertical overlap is TopInFront or BottomInFront, not {o:?}"
                ))
            }
        };
        let brick_offset =
            finite(self.brick_offset.unwrap_or(0.5), "brick offset")?.rem_euclid(1.0);
        let h_spacing = finite(self.h_spacing.unwrap_or(0.0), "spacing")?;
        let v_spacing = finite(self.v_spacing.unwrap_or(0.0), "spacing")?;
        if self.width + h_spacing <= 0.0 || self.height + v_spacing <= 0.0 {
            return Err("a pattern's spacing leaves a positive pitch".to_string());
        }
        let offset = self.offset.unwrap_or([0.0, 0.0]);
        let scale = self.scale.unwrap_or([1.0, 1.0]);
        for v in offset.iter().chain(scale.iter()) {
            finite(*v, "placement")?;
        }
        if scale[0] == 0.0 || scale[1] == 0.0 {
            return Err("a pattern's scale is not zero".to_string());
        }
        let rotation_deg = finite(self.rotation_deg.unwrap_or(0.0), "rotation")?;
        let mut items = Vec::with_capacity(self.items.len());
        for item in &self.items {
            let mut anchors = Vec::with_capacity(item.anchors.len());
            for a in &item.anchors {
                for p in [a.anchor, a.left, a.right] {
                    finite_point(p)?;
                }
                anchors.push(a.to_parse());
            }
            let fill_rule = paged_model::FillRule::parse(item.fill_rule.as_deref().unwrap_or(""))
                .ok_or_else(|| {
                format!(
                    "a fill rule is NonZero or EvenOdd, not {:?}",
                    item.fill_rule
                )
            })?;
            let stroke_weight =
                finite(item.stroke_weight.unwrap_or(0.0), "stroke weight")?.max(0.0);
            items.push(paged_model::PatternItem {
                anchors,
                subpath_starts: item.subpath_starts.clone(),
                subpath_open: item.subpath_open.clone(),
                fill_rule,
                fill: item
                    .fill
                    .as_ref()
                    .map(PatternColorSpec::to_model)
                    .transpose()?,
                stroke: item
                    .stroke
                    .as_ref()
                    .map(PatternColorSpec::to_model)
                    .transpose()?,
                stroke_weight,
            });
        }
        Ok(paged_model::PatternEntry {
            self_id,
            name,
            width: self.width,
            height: self.height,
            layout: paged_model::PatternLayout {
                kind,
                brick_offset,
                h_spacing,
                v_spacing,
                h_overlap,
                v_overlap,
            },
            placement: paged_model::PatternPlacement {
                offset,
                scale,
                rotation_deg,
            },
            items,
        })
    }

    /// The wire form of a model pattern.
    pub fn from_model(p: &paged_model::PatternEntry) -> Self {
        use paged_model::{HorizontalOverlap, VerticalOverlap};
        let l = &p.layout;
        PatternSpec {
            width: p.width,
            height: p.height,
            items: p
                .items
                .iter()
                .map(|i| PatternItemSpec {
                    anchors: i.anchors.iter().map(PathAnchorSpec::from_parse).collect(),
                    subpath_starts: i.subpath_starts.clone(),
                    subpath_open: i.subpath_open.clone(),
                    fill_rule: (!i.fill_rule.is_non_zero())
                        .then(|| i.fill_rule.as_str().to_string()),
                    fill: i.fill.as_ref().map(PatternColorSpec::from_model),
                    stroke: i.stroke.as_ref().map(PatternColorSpec::from_model),
                    stroke_weight: (i.stroke_weight != 0.0).then_some(i.stroke_weight),
                })
                .collect(),
            tile_type: Some(l.kind.as_str().to_string()),
            brick_offset: Some(l.brick_offset),
            h_spacing: Some(l.h_spacing),
            v_spacing: Some(l.v_spacing),
            h_overlap: Some(
                match l.h_overlap {
                    HorizontalOverlap::LeftInFront => "LeftInFront",
                    HorizontalOverlap::RightInFront => "RightInFront",
                }
                .to_string(),
            ),
            v_overlap: Some(
                match l.v_overlap {
                    VerticalOverlap::TopInFront => "TopInFront",
                    VerticalOverlap::BottomInFront => "BottomInFront",
                }
                .to_string(),
            ),
            offset: Some(p.placement.offset),
            scale: Some(p.placement.scale),
            rotation_deg: Some(p.placement.rotation_deg),
        }
    }
}

/// Engine ADR 1048 — a frame's native mesh fill on the wire: the
/// mirror of `paged_model::MeshFill` (points in the frame's inner
/// coordinates; colours inline, `space` as a swatch's).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MeshFillSpec {
    /// A gradient mesh: one or more grids of patches.
    Mesh { grids: Vec<MeshGridSpec> },
    /// A freeform gradient: coloured points, and lines through some of
    /// them (each a list of point indices, two or more).
    Freeform {
        points: Vec<FreeformPointSpec>,
        #[serde(default)]
        lines: Vec<Vec<u32>>,
    },
}

/// One grid of a gradient mesh: `rows × cols` patches over
/// `(rows + 1) × (cols + 1)` nodes, row-major from the top-left.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshGridSpec {
    pub rows: u32,
    pub cols: u32,
    pub nodes: Vec<MeshNodeSpec>,
    /// Per patch (row-major) its interior control points `p11 p12 p21
    /// p22` — tensor patches; empty: Coons patches.
    #[serde(default)]
    pub tensor: Vec<[[f32; 2]; 4]>,
}

/// One mesh point: its position, its four handles (towards the previous
/// column, the next column, the previous row, the next row) and colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshNodeSpec {
    pub point: [f32; 2],
    pub handles: [[f32; 2]; 4],
    pub color: MeshColorSpec,
}

/// A mesh or freeform point's colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshColorSpec {
    /// `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`, as a swatch's `space`.
    pub space: String,
    pub value: Vec<f32>,
    /// 0..=100; absent is 100 (clamped on apply).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity_pct: Option<f32>,
}

/// One freeform colour point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FreeformPointSpec {
    pub point: [f32; 2],
    pub color: MeshColorSpec,
    /// How far the colour holds before it blends, in percent (0..=100)
    /// of the frame's box diagonal; absent is 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spread_pct: Option<f32>,
}

impl MeshColorSpec {
    fn to_model(&self) -> Result<paged_model::MeshColor, String> {
        let space = paged_model::ColorSpace::from_attr(&self.space);
        let channels = match space {
            paged_model::ColorSpace::Cmyk => 4,
            paged_model::ColorSpace::Rgb | paged_model::ColorSpace::Lab => 3,
            paged_model::ColorSpace::Gray => 1,
            paged_model::ColorSpace::Unknown => {
                return Err(format!(
                    "a colour space is CMYK, RGB, LAB or Gray, not {:?}",
                    self.space
                ))
            }
        };
        if self.value.len() != channels || self.value.iter().any(|v| !v.is_finite()) {
            return Err(format!(
                "a {} colour has {channels} finite values, not {:?}",
                self.space, self.value
            ));
        }
        Ok(paged_model::MeshColor {
            space,
            value: self.value.clone(),
            opacity_pct: self
                .opacity_pct
                .filter(|o| o.is_finite())
                .map(|o| o.clamp(0.0, 100.0))
                .filter(|o| *o < 100.0),
        })
    }

    fn from_model(c: &paged_model::MeshColor) -> Self {
        MeshColorSpec {
            space: c.space.as_attr().to_string(),
            value: c.value.clone(),
            opacity_pct: c.opacity_pct,
        }
    }
}

fn finite_point(p: [f32; 2]) -> Result<[f32; 2], String> {
    if p.iter().all(|v| v.is_finite()) {
        Ok(p)
    } else {
        Err(format!("a point is finite, not {p:?}"))
    }
}

impl MeshFillSpec {
    /// The model's fill, or why the spec is not one: a grid whose node
    /// count is not `(rows + 1) × (cols + 1)`, a tensor list that is not
    /// one entry per patch, a line through a point that does not exist,
    /// an unknown colour space or a value that is not finite.
    pub fn to_model(&self) -> Result<paged_model::MeshFill, String> {
        match self {
            MeshFillSpec::Mesh { grids } => {
                let mut out = Vec::with_capacity(grids.len());
                for (gi, g) in grids.iter().enumerate() {
                    let grid = paged_model::MeshGrid {
                        rows: g.rows,
                        cols: g.cols,
                        nodes: g
                            .nodes
                            .iter()
                            .map(|n| {
                                Ok(paged_model::MeshNode {
                                    point: finite_point(n.point)?,
                                    handles: [
                                        finite_point(n.handles[0])?,
                                        finite_point(n.handles[1])?,
                                        finite_point(n.handles[2])?,
                                        finite_point(n.handles[3])?,
                                    ],
                                    color: n.color.to_model()?,
                                })
                            })
                            .collect::<Result<Vec<_>, String>>()?,
                        tensor: g
                            .tensor
                            .iter()
                            .map(|t| {
                                Ok([
                                    finite_point(t[0])?,
                                    finite_point(t[1])?,
                                    finite_point(t[2])?,
                                    finite_point(t[3])?,
                                ])
                            })
                            .collect::<Result<Vec<_>, String>>()?,
                    };
                    if !grid.is_well_formed() {
                        return Err(format!(
                            "grid {gi}: {} × {} patches need {} nodes and no tensor or {} \
                             tensor entries, not {} and {}",
                            g.rows,
                            g.cols,
                            (u64::from(g.rows) + 1) * (u64::from(g.cols) + 1),
                            u64::from(g.rows) * u64::from(g.cols),
                            g.nodes.len(),
                            g.tensor.len()
                        ));
                    }
                    out.push(grid);
                }
                Ok(paged_model::MeshFill::Mesh(paged_model::GradientMesh {
                    grids: out,
                }))
            }
            MeshFillSpec::Freeform { points, lines } => {
                let points = points
                    .iter()
                    .map(|p| {
                        Ok(paged_model::FreeformPoint {
                            point: finite_point(p.point)?,
                            color: p.color.to_model()?,
                            spread_pct: p
                                .spread_pct
                                .filter(|s| s.is_finite())
                                .map(|s| s.clamp(0.0, 100.0))
                                .filter(|s| *s > 0.0),
                        })
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                for (li, l) in lines.iter().enumerate() {
                    if l.len() < 2 {
                        return Err(format!("line {li} runs through two points or more"));
                    }
                    if let Some(i) = l.iter().find(|&&i| i as usize >= points.len()) {
                        return Err(format!("line {li} names point {i}, which does not exist"));
                    }
                }
                Ok(paged_model::MeshFill::Freeform(
                    paged_model::FreeformGradient {
                        points,
                        lines: lines.clone(),
                    },
                ))
            }
        }
    }

    /// The wire form of the model's fill.
    pub fn from_model(fill: &paged_model::MeshFill) -> Self {
        match fill {
            paged_model::MeshFill::Mesh(m) => MeshFillSpec::Mesh {
                grids: m
                    .grids
                    .iter()
                    .map(|g| MeshGridSpec {
                        rows: g.rows,
                        cols: g.cols,
                        nodes: g
                            .nodes
                            .iter()
                            .map(|n| MeshNodeSpec {
                                point: n.point,
                                handles: n.handles,
                                color: MeshColorSpec::from_model(&n.color),
                            })
                            .collect(),
                        tensor: g.tensor.clone(),
                    })
                    .collect(),
            },
            paged_model::MeshFill::Freeform(f) => MeshFillSpec::Freeform {
                points: f
                    .points
                    .iter()
                    .map(|p| FreeformPointSpec {
                        point: p.point,
                        color: MeshColorSpec::from_model(&p.color),
                        spread_pct: p.spread_pct,
                    })
                    .collect(),
                lines: f.lines.clone(),
            },
        }
    }
}

/// Engine ADR 1007 — a gradient stop's inline colour on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StopColorSpec {
    /// `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`, as a swatch's `space`.
    pub space: String,
    /// Channel values in `space` (CMYK percent, RGB 0..=255, Lab
    /// `L* a* b*`, Gray percent).
    pub value: Vec<f32>,
}

/// Wire description of a gradient swatch, mirroring `GradientEntry`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Type`: `"Linear"` | `"Radial"` | `"Conic"` (engine ADR 1007).
    pub kind: String,
    pub stops: Vec<GradientStopSpec>,
}

/// Wire description of a colour group, mirroring `ColorGroupEntry`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ColorGroupSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Color/<id>` (or `Swatch/<id>`) member refs, in order.
    #[serde(default)]
    pub members: Vec<String>,
}
