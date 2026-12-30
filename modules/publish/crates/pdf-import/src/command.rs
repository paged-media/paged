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
//! The module's commands on artwork (publish ADR 662): where a page of a
//! file goes when a document places it (`placeVectors`), what a frame that
//! shows a file's page becomes (`convertPlacedToVectors`), and what there is
//! to say of either. The editor asks through the wasm surface, a host
//! without one calls these; each then pastes what [`crate::snippet`] makes
//! of the request.

use std::collections::HashMap;
use std::sync::LazyLock;

use kurbo::{Affine, Point};
use paged_loss::LossEntry;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::snippet::{place, PlaceError, PlaceRequest, PlaceResult};
use crate::vectors::ir::PdfInfo;
use crate::vectors::{inspect, ReadError};

/// Why a command does nothing: a code and the reason in words.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{code}: {reason}")]
pub struct Refused {
    pub code: &'static str,
    pub reason: String,
}

impl Refused {
    pub fn failed(reason: impl Into<String>) -> Refused {
        Refused {
            code: "failed",
            reason: reason.into(),
        }
    }

    fn invalid(reason: impl Into<String>) -> Refused {
        Refused {
            code: "invalidValue",
            reason: reason.into(),
        }
    }
}

impl From<ReadError> for Refused {
    fn from(e: ReadError) -> Refused {
        Refused {
            code: e.code(),
            reason: e.to_string(),
        }
    }
}

impl From<PlaceError> for Refused {
    fn from(e: PlaceError) -> Refused {
        Refused {
            code: e.code(),
            reason: e.to_string(),
        }
    }
}

/// `placeVectors`' arguments, the file's bytes and the page apart.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlaceArgs {
    pub name: String,
    /// The page of the file, from 1.
    pub page: f64,
    /// Percent; none: 100, or what fits the target page.
    pub scale: Option<f64>,
    /// The top left on the target page, in points; none: centred.
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub text: Option<String>,
    pub page_box: Option<String>,
}

/// What a file is, and the request that places a page of it.
#[derive(Debug, Clone, Serialize)]
pub struct Planned {
    pub info: PdfInfo,
    pub request: PlaceRequest,
}

/// Where the page `args` name goes on a page of `width` by `height` points.
pub fn place_request(
    bytes: &[u8],
    args: &PlaceArgs,
    [width, height]: [f64; 2],
) -> Result<Planned, Refused> {
    let info = inspect(bytes)?;
    let count = info.pages.len();
    let page = args.page;
    if page.fract() != 0.0 || page < 1.0 || page > count as f64 {
        let why = format!("page {page} does not exist (the file has {count})");
        return Err(Refused::invalid(why));
    }
    if args.scale.is_some_and(|s| !(1.0..=10000.0).contains(&s)) {
        return Err(Refused::invalid("the scale is 1–10000 %"));
    }
    let index = page as usize - 1;
    let lower = args.name.to_ascii_lowercase();
    let cut = [".pdf", ".ai"].iter().find(|e| lower.ends_with(**e));
    let name = &args.name[..args.name.len() - cut.map_or(0, |e| e.len())];
    let mut request = PlaceRequest {
        page: index,
        page_box: args.page_box.clone(),
        placement: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
        missing_fonts: Vec::new(),
        text: args.text.clone(),
        group: Some(true),
        name: Some(name.to_string()),
        clip: None,
        sample_ppi: None,
    };
    // The file reports its crop box; any other is read from the page.
    let crop = &info.pages[index];
    let mut size = (f64::from(crop.width_pt), f64::from(crop.height_pt));
    if args.page_box.as_deref().is_some_and(|b| b != "crop") {
        if let Ok(read) = place(bytes, &request) {
            size = (read.width_pt.into(), read.height_pt.into());
        }
    }
    // 100 %, unless the page would overhang the target page: then it fits.
    let fit = (width / size.0).min(height / size.1).min(1.0);
    let scale = args.scale.map_or(fit, |percent| percent / 100.0);
    let x = args.x.unwrap_or((width - size.0 * scale) / 2.0);
    let y = args.y.unwrap_or((height - size.1 * scale) / 2.0);
    request.placement = [scale, 0.0, 0.0, scale, x, y];
    Ok(Planned { info, request })
}

/// A frame that shows a page of a file, as the document has it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlacedFrame {
    /// `[top, left, bottom, right]` in the frame's own space.
    pub bounds: [f64; 4],
    /// The frame's space → the page's.
    pub item_transform: Option<[f64; 6]>,
    /// The file's page → the frame's space; none: stretched over the frame.
    pub image_transform: Option<[f64; 6]>,
    /// The page of the file it shows, from 1.
    pub page: Option<f64>,
    pub text: Option<String>,
}

/// What the refusals of a conversion say.
pub const NOT_PLACED: &str = "the frame is not a placed PDF or Illustrator file";
pub const SELECT_ONE: &str = "select one placed PDF or Illustrator frame";
pub const NO_BYTES: &str = "the placed file's bytes are not available yet";

/// The items that stand for what `frame` shows of `bytes`: its page where it
/// is, cut to the frame's outline.
pub fn convert_request(bytes: &[u8], frame: &PlacedFrame) -> Result<Planned, Refused> {
    let info = match inspect(bytes) {
        Err(ReadError::NotPdf) => return Err(Refused::failed(NOT_PLACED)),
        read => read?,
    };
    let last = info.pages.len();
    let shown = frame.page.unwrap_or(1.0).round().max(1.0) as usize;
    let index = shown.min(last).saturating_sub(1);
    let [top, left, bottom, right] = frame.bounds;
    let inner = match (frame.image_transform, info.pages.get(index)) {
        (Some(m), Some(_)) if m.iter().all(|n| n.is_finite()) => Affine::new(m),
        (_, Some(page)) if page.width_pt > 0.0 && page.height_pt > 0.0 => {
            let (w, h) = (f64::from(page.width_pt), f64::from(page.height_pt));
            Affine::new([(right - left) / w, 0.0, 0.0, (bottom - top) / h, left, top])
        }
        _ => return Err(Refused::failed(NOT_PLACED)),
    };
    let to_page = frame.item_transform.map_or(Affine::IDENTITY, Affine::new);
    let outline = [(left, top), (right, top), (right, bottom), (left, bottom)];
    let clip = outline.map(|corner| {
        let p = to_page * Point::from(corner);
        [p.x as f32, p.y as f32]
    });
    let request = PlaceRequest {
        page: index,
        page_box: None,
        placement: (to_page * inner).as_coeffs(),
        missing_fonts: Vec::new(),
        text: frame.text.clone(),
        group: Some(true),
        name: None,
        clip: Some(clip.to_vec()),
        sample_ppi: None,
    };
    Ok(Planned { info, request })
}

/// The English of the bundle's report of a placement, by the reader's codes
/// (`placed-losses.json`; the bundle's `vectors.test.ts` holds the two
/// equal).
static WORDS: LazyLock<HashMap<&str, &str>> =
    LazyLock::new(|| serde_json::from_str(include_str!("placed-losses.json")).unwrap_or_default());

/// `text` with its plurals chosen for `count`.
fn counted(text: &str, count: usize) -> String {
    let form = if count == 1 { "one {" } else { "other {" };
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, plural)) = rest.split_once("{count, plural, ") {
        out.push_str(before);
        let Some((_, chosen)) = plural.split_once(form) else {
            break;
        };
        let words = chosen.split('}').next().unwrap_or_default();
        out.push_str(&words.replace('#', &count.to_string()));
        rest = plural.split_once("}}").map_or("", |(_, after)| after);
    }
    out + rest
}

fn worded(loss: &LossEntry) -> String {
    match WORDS.get(loss.code.as_str()) {
        Some(text) => counted(text, loss.count),
        None if !loss.message.is_empty() => format!("{}: {}", loss.code, loss.message),
        None => counted(WORDS["unknown"], loss.count).replace("{code}", &loss.code),
    }
}

/// What a placement answers: what the file was, what it became and what it
/// lost. `outlined` are the font families the document lacks, whose text
/// became outlines.
pub fn answer(info: &PdfInfo, placed: &PlaceResult, outlined: &[String]) -> Value {
    let row = |code: &str, count: usize, message: String| {
        json!({
            "code": code,
            "count": count,
            "message": message,
        })
    };
    let said = |code: &str| WORDS.get(code).copied().unwrap_or_default().to_string();
    let mut losses: Vec<Value> = placed
        .losses
        .iter()
        .map(|l| row(&l.code, l.count, worded(l)))
        .collect();
    losses.push(row("colours", 1, said("colours")));
    if info.ai.as_ref().is_some_and(|ai| ai.has_private_data) {
        losses.push(row("aiPrivate", 1, said("aiPrivate")));
    }
    if !outlined.is_empty() {
        let message = said("outlinedFonts").replace("{fonts}", &outlined.join(", "));
        losses.push(row("outlinedFonts", outlined.len(), message));
    }
    json!({
        "placed": true,
        "format": info.format,
        "pageCount": info.pages.len(),
        "counts": placed.counts,
        "losses": losses,
        "outlinedFonts": outlined,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_frames_page_stands_where_the_frame_shows_it() {
        // A page of 200 by 100 pt, shown at half its size in a frame moved
        // by (50, 70).
        let bytes = pdf(200, 100);
        let mut frame = PlacedFrame {
            bounds: [0.0, 0.0, 60.0, 80.0],
            item_transform: Some([1.0, 0.0, 0.0, 1.0, 50.0, 70.0]),
            image_transform: Some([0.5, 0.0, 0.0, 0.5, 10.0, 20.0]),
            page: Some(7.0),
            text: None,
        };
        let planned = convert_request(&bytes, &frame).unwrap().request;
        assert_eq!(planned.page, 0, "a page past the end is the last");
        assert_eq!(planned.placement, [0.5, 0.0, 0.0, 0.5, 60.0, 90.0]);
        let clip = [[50.0, 70.0], [130.0, 70.0], [130.0, 130.0], [50.0, 130.0]];
        assert_eq!(planned.clip.unwrap(), clip);

        frame.image_transform = None;
        let planned = convert_request(&bytes, &frame).unwrap().request;
        assert_eq!(planned.placement, [0.4, 0.0, 0.0, 0.6, 50.0, 70.0]);

        let why = convert_request(b"GIF89a", &frame).unwrap_err();
        assert_eq!((why.code, why.reason.as_str()), ("failed", NOT_PLACED));
    }

    #[test]
    fn a_page_is_centred_and_never_overhangs() {
        let bytes = pdf(200, 100);
        let args = |page: f64, scale: Option<f64>| PlaceArgs {
            name: "Art.PDF".into(),
            page,
            scale,
            ..PlaceArgs::default()
        };
        let on = |args: &PlaceArgs, size: [f64; 2]| place_request(&bytes, args, size);
        let planned = on(&args(1.0, None), [400.0, 400.0]).unwrap().request;
        assert_eq!(planned.placement, [1.0, 0.0, 0.0, 1.0, 100.0, 150.0]);
        assert_eq!(planned.name.as_deref(), Some("Art"));
        let planned = on(&args(1.0, None), [100.0, 100.0]).unwrap().request;
        assert_eq!(planned.placement, [0.5, 0.0, 0.0, 0.5, 0.0, 25.0]);
        let planned = on(&args(1.0, Some(300.0)), [400.0, 400.0]).unwrap();
        assert_eq!(planned.request.placement[0], 3.0);
        for (args, why) in [
            (args(2.0, None), "page 2 does not exist (the file has 1)"),
            (args(1.5, None), "page 1.5 does not exist (the file has 1)"),
            (args(1.0, Some(0.5)), "the scale is 1–10000 %"),
        ] {
            let refused = on(&args, [400.0, 400.0]).unwrap_err();
            assert_eq!((refused.code, &*refused.reason), ("invalidValue", why));
        }
    }

    #[test]
    fn losses_are_counted_in_words() {
        let entry = |code: &str, count: usize| LossEntry {
            count,
            ..LossEntry::new(code, paged_loss::LossSeverity::Dropped, "")
        };
        assert_eq!(
            worded(&entry("shading.mesh_sampled", 1)),
            "1 mesh shading was sampled to an image"
        );
        assert_eq!(
            worded(&entry("shading.mesh_sampled", 3)),
            "3 mesh shadings were sampled to an image"
        );
        assert_eq!(worded(&entry("new.one", 2)), "new.one: 2 objects");
        for code in crate::losses::codes() {
            assert!(WORDS.contains_key(code), "{code}");
        }
    }

    /// A PDF of one empty page.
    fn pdf(width: u32, height: u32) -> Vec<u8> {
        let page = format!("/MediaBox [0 0 {width} {height}]");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            format!("<< /Type /Page /Parent 2 0 R {page} >>"),
        ];
        let mut out = String::from("%PDF-1.7\n");
        let mut places = Vec::new();
        for (n, object) in objects.iter().enumerate() {
            places.push(out.len());
            out += &format!("{} 0 obj\n{object}\nendobj\n", n + 1);
        }
        let at = out.len();
        out += "xref\n0 4\n0000000000 65535 f \n";
        for place in places {
            out += &format!("{place:010} 00000 n \n");
        }
        out += &format!("trailer << /Size 4 /Root 1 0 R >>\nstartxref\n{at}\n%%EOF\n");
        out.into_bytes()
    }
}
