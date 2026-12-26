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

//! The planar arrangement's reply (`RequestPlanarRegions`,
//! `paged.planarRegions`, `paged read planar-regions`): its faces and,
//! since engine ADR 1395, each face's edge ids and the gaps an open input
//! leaves. The fields ADR 1395 added are optional on the wire, so a reader
//! of an older engine sees them absent rather than empty.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use super::PathAnchorTriple;

/// B-22 (protocol v57) — one face of a planar arrangement: a connected
/// region of the plane whose containment signature is constant.
///
/// Coordinates are in the FIRST named element's own space, the one
/// `PathAnchors` reports for it; the others are brought into it through
/// their transforms (engine ADR 1504), as `pathfinderBoolean` does.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarFaceWire {
    /// Stable id — `"<signature>#<component>"`, e.g. `"0-1#0"`. Stable
    /// across calls with the same inputs, which is what lets a hover
    /// query's id ride straight into `pathfinderFaces`.
    pub id: String,
    /// Indices into the REQUEST's `element_ids` whose interior contains
    /// this face.
    pub signature: Vec<u32>,
    /// The face outline (closed). A face with holes carries them as
    /// extra contours.
    pub anchors: Vec<PathAnchorTriple>,
    /// Per-contour boundaries into `anchors`.
    pub subpath_starts: Vec<u32>,
    /// Unsigned area, outer contour minus holes.
    pub area: f32,
    /// A point strictly inside the face — what a hover highlight or a
    /// fill drop can key off without re-deriving containment.
    pub inside: [f32; 2],
    /// Engine ADR 1395 — the ids of the edges round the face, each once:
    /// `"<inputs>~<n>"`, the inputs the edge separates and its place among
    /// their edges. Stable for the same inputs, like the face id.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edge_ids: Vec<String>,
    /// Engine ADR 1395 — the gaps (`PlanarRegionsResult::gaps`) that open
    /// this face: its outline is closed only by a segment no input draws.
    /// Absent for a closed face.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gap_ids: Vec<String>,
}

/// Engine ADR 1395 — a gap in the arrangement's boundary: an open subpath
/// whose closing segment (last anchor back to the first, which the
/// arrangement adds) no input draws, with at least one end that meets no
/// other edge.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarGapWire {
    /// `"<input>/<subpath>"` — the open subpath the gap belongs to.
    pub id: String,
    /// Index into the REQUEST's `element_ids` of the open path.
    pub input: u32,
    /// The subpath's index within that path.
    pub subpath: u32,
    /// Where the drawn path stops (its last anchor), raw path space.
    pub from: [f32; 2],
    /// Where it starts (its first anchor): the gap spans `from` → `to`.
    pub to: [f32; 2],
    /// Whether `from` / `to` meet no other edge.
    pub dangling: [bool; 2],
    /// The drawn edges of the open path that end at the gap.
    pub edge_ids: Vec<String>,
    /// The edges only the closing segment makes.
    pub chord_edge_ids: Vec<String>,
    /// The faces the gap opens: the closing segment completes their
    /// outline, and without it they reach the outside.
    pub face_ids: Vec<String>,
}

/// Engine ADR 1508 — one edge of the arrangement: the part of a path
/// between two places where paths meet, in the faces' space.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarEdgeWire {
    /// The id of its first piece (a face's `edgeIds`); stable for the same
    /// inputs, like a face's id.
    pub id: String,
    /// Indices into the REQUEST's `element_ids` of the paths that draw it
    /// (more than one where they coincide).
    pub inputs: Vec<u32>,
    /// The curve, open unless `closed`.
    pub anchors: Vec<PathAnchorTriple>,
    /// The path meets nothing: the edge is its whole outline.
    pub closed: bool,
    /// `false` for the segment that only closes an open path.
    pub drawn: bool,
    /// Its pieces, as a face's `edgeIds` name them.
    pub edge_ids: Vec<String>,
    /// The faces beside it: none, one or two.
    pub face_ids: Vec<String>,
}

/// B-22 (protocol v57) — `RequestPlanarRegions` reply.
#[derive(Debug, Clone, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PlanarRegionsResult {
    /// `false` when the request could not be answered at all — no
    /// document, an id that doesn't resolve, or more inputs than the
    /// kernel's cap. `reason` says which. Never a truncated answer.
    pub found: bool,
    /// Populated when `found`. With a `point` in the request this holds
    /// at most one face (empty means the point is outside every input).
    pub faces: Vec<PlanarFaceWire>,
    /// How many inputs the arrangement was built from.
    pub input_count: u32,
    /// `true` when the resolved faces tile the union of the inputs.
    /// `false` flags that the enumeration missed a sliver — the faces
    /// listed are all real, the list just isn't exhaustive. Always
    /// `true` for a point query (one face is not a tiling claim).
    pub complete: bool,
    /// Why `found` is false. `None` on success.
    #[serde(default)]
    pub reason: Option<String>,
    /// Engine ADR 1395 — where an open input leaves the boundary unclosed,
    /// in input order. With a `point`, the gaps that open the face under
    /// it. Absent when there is none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gaps: Vec<PlanarGapWire>,
    /// Engine ADR 1508 — every edge, when the request asked for `edges`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edges: Vec<PlanarEdgeWire>,
}

impl PlanarRegionsResult {
    /// The honest refusal: `found: false` with the reason, never an empty
    /// face list that reads as "these paths divide into nothing".
    pub fn refused(reason: impl Into<String>) -> Self {
        Self {
            found: false,
            faces: Vec::new(),
            input_count: 0,
            complete: false,
            reason: Some(reason.into()),
            gaps: Vec::new(),
            edges: Vec::new(),
        }
    }
}
