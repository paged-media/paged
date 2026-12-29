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

//! Data ADR 548 (D-14), engine ADR 1014 amendment 3, PM-0023 D9 — an image
//! binding: the picture the data resolved, placed in its graphic frame with
//! its fit. Every host places a data picture through [`image`]: the editor
//! hands over the link its asset pipeline resolved (`doc.dataApply({
//! lowered })`), `paged data apply` the bytes it read or fetched.
//!
//! A link and a picture's bytes are two lanes of one placement, and the
//! frame takes the new picture whatever the last run left in it:
//!
//! - a **link** (a uri the host's resolver serves: the editor's asset
//!   store, a file beside the document) clears bytes an earlier run put in
//!   the frame, which the renderer would show over any link, and the old
//!   picture's transform, so the fit applies to the new picture;
//! - **bytes** go in as the frame's own picture, and the fit is resolved
//!   into the picture's transform, as InDesign does on place, so the
//!   model, the render and an exported IDML carry the fitted placement.
//!
//! Either way it is one batch: one undo step, or nothing written.

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_model::fitting::{fit_transform, FitMode};
use paged_model::Bounds;
use paged_mutate::{PropertyPath, Value as Property};
use serde_json::{json, Value};

/// The picture a data binding places.
pub enum Picture<'a> {
    /// A uri the host's resolver serves.
    Link(&'a str),
    /// The picture's encoded bytes, carried by the document.
    Bytes(&'a [u8]),
}

/// A graphic frame as the placement reads it.
struct Frame {
    address: String,
    id: ElementId,
    bounds: Bounds,
    /// The fitting's reference point (only a Rectangle carries a fitting).
    reference: Option<String>,
    rectangle: bool,
    /// Whether it stands in text (an inline frame of a story).
    in_text: bool,
    /// Whether it carries picture bytes of its own.
    inline: bool,
    /// Whether its picture has a transform of its own.
    transformed: bool,
}

/// The graphic frame `frame` names (its `Self`, or its address).
fn frame_of(model: &CanvasModel, frame: &str) -> Option<Frame> {
    if let Some(f) = inline_frame(model, frame) {
        return Some(f);
    }
    let address = if frame.contains(':') {
        frame.to_string()
    } else {
        model
            .resolve_address(&format!("frame:{frame}"))?
            .to_string()
    };
    let id = ElementId::parse(&address)?;
    let raw = id.raw_id().to_string();
    let is = |sid: &Option<String>| sid.as_deref() == Some(raw.as_str());
    model.scene().spreads.iter().find_map(|parsed| {
        let s = &parsed.spread;
        let (bounds, reference, inline, transformed) = match &id {
            ElementId::Rectangle(_) => s.rectangles.iter().find(|f| is(&f.self_id)).map(|f| {
                (
                    f.bounds,
                    f.frame_fitting
                        .as_ref()
                        .and_then(|ff| ff.reference_point.clone()),
                    f.image_bytes.is_some(),
                    f.image_item_transform.is_some(),
                )
            }),
            ElementId::Oval(_) => s.ovals.iter().find(|f| is(&f.self_id)).map(|f| {
                (
                    f.bounds,
                    None,
                    f.image_bytes.is_some(),
                    f.image_item_transform.is_some(),
                )
            }),
            ElementId::Polygon(_) => s.polygons.iter().find(|f| is(&f.self_id)).map(|f| {
                (
                    f.bounds,
                    None,
                    f.image_bytes.is_some(),
                    f.image_item_transform.is_some(),
                )
            }),
            _ => None,
        }?;
        Some(Frame {
            address: address.clone(),
            rectangle: matches!(id, ElementId::Rectangle(_)),
            in_text: false,
            id: id.clone(),
            bounds,
            reference,
            inline,
            transformed,
        })
    })
}

/// The graphic frame standing in a story's text that `frame` names.
fn inline_frame(model: &CanvasModel, frame: &str) -> Option<Frame> {
    let raw = frame.strip_prefix("rectangle:").unwrap_or(frame);
    let f = model
        .scene()
        .stories
        .iter()
        .find_map(|s| paged_model::anchored_frame_in(&s.story.paragraphs, raw))
        .filter(|f| matches!(f.frame_kind, paged_model::AnchoredFrameKind::Rectangle))?;
    Some(Frame {
        address: format!("rectangle:{raw}"),
        id: ElementId::Rectangle(raw.to_string()),
        bounds: f.bounds?,
        reference: f
            .frame_fitting
            .as_ref()
            .and_then(|ff| ff.reference_point.clone()),
        rectangle: true,
        in_text: true,
        inline: f.image_bytes.is_some(),
        transformed: f.image_item_transform.is_some(),
    })
}

/// Place `picture` for image binding `binding` in the graphic frame `frame`
/// (its `Self`, or its address) with the IDML fit `fit`
/// (`Proportionally`, `FillProportionally`, `FitContentToFrame`, …): the
/// report, as one undo step, or an error and nothing written. A preview
/// places in a copy of the document (engine ADR 1310).
pub fn image(
    model: &mut CanvasModel,
    binding: &str,
    frame: &str,
    picture: Picture<'_>,
    fit: Option<&str>,
    preview: bool,
) -> Result<Value, String> {
    if preview {
        let mut copy = model
            .sandbox()
            .map_err(|e| format!("copy the document: {e:?}"))?;
        let mut report = write(&mut copy, binding, frame, picture, fit)?;
        report["preview"] = json!(true);
        return Ok(report);
    }
    write(model, binding, frame, picture, fit)
}

/// A picture's placement, planned: the frame's address, the ops that place
/// it (one batch), and what the report shows.
pub struct Planned {
    pub address: String,
    pub ops: Vec<Mutation>,
    pub shown: Value,
    pub transform: Option<[f32; 6]>,
}

fn write(
    model: &mut CanvasModel,
    binding: &str,
    frame: &str,
    picture: Picture<'_>,
    fit: Option<&str>,
) -> Result<Value, String> {
    let planned = plan(model, frame, picture, fit)?;
    model
        .apply_mutation(&Mutation::Batch {
            ops: planned.ops,
            label: None,
        })
        .map_err(|e| format!("{}: the picture was refused: {e}", planned.address))?;
    Ok(json!({
        "binding": binding,
        "frame": planned.address,
        "picture": planned.shown,
        "fit": fit.filter(|s| !s.is_empty()),
        "transform": planned.transform,
    }))
}

/// Plan placing `picture` in the graphic frame `frame` with the fit `fit`,
/// writing nothing: the batch a placement writes, which a caller may send
/// with other writes (a data set's).
pub fn plan(
    model: &CanvasModel,
    frame: &str,
    picture: Picture<'_>,
    fit: Option<&str>,
) -> Result<Planned, String> {
    let f = frame_of(model, frame).ok_or_else(|| {
        format!("no graphic frame {frame} in the document (a rectangle, an oval or a polygon)")
    })?;
    let fit = fit.filter(|s| !s.is_empty());
    let transform_op = |t: Option<[f32; 6]>| Mutation::SetElementProperty {
        element_id: f.id.clone(),
        path: PropertyPath::ImageContentTransform,
        value: Property::Transform(t),
    };
    let mut ops = Vec::new();
    let (shown, transform) = match picture {
        Picture::Link(uri) => {
            if uri.is_empty() {
                return Err("name the picture's uri".into());
            }
            if f.inline {
                ops.push(Mutation::ReplaceImageBytes {
                    element_id: f.address.clone(),
                    bytes: None,
                });
            }
            if f.transformed {
                ops.push(transform_op(None));
            }
            ops.push(Mutation::PlaceImage {
                element_id: f.address.clone(),
                uri: uri.to_string(),
                fit: fit.map(str::to_string),
            });
            (json!({ "link": uri }), None)
        }
        Picture::Bytes(bytes) => {
            let info = paged_raster::probe(bytes)
                .map_err(|e| format!("not an image the engine decodes ({e})"))?;
            ops.push(Mutation::ReplaceImageBytes {
                element_id: f.address.clone(),
                bytes: Some(bytes.to_vec().into()),
            });
            // Only a Rectangle carries a fitting (IDML `<FrameFittingOption>`).
            let fitting = fit.filter(|_| f.rectangle);
            // An inline frame's fit is the transform it resolves to below.
            if let Some(fit) = fitting.filter(|_| !f.in_text) {
                ops.push(Mutation::SetElementProperty {
                    element_id: f.id.clone(),
                    path: PropertyPath::FrameFittingType,
                    value: Property::Text(fit.to_string()),
                });
            }
            let t = fitting.and_then(FitMode::from_idml).and_then(|mode| {
                fit_transform(
                    mode,
                    f.reference.as_deref(),
                    f.bounds,
                    info.width as f32,
                    info.height as f32,
                )
            });
            // The last picture's transform never carries over to a new one.
            if t.is_some() || f.transformed {
                ops.push(transform_op(t));
            }
            (
                json!({ "bytes": bytes.len(), "width": info.width, "height": info.height }),
                t,
            )
        }
    };
    Ok(Planned {
        address: f.address,
        ops,
        shown,
        transform,
    })
}
