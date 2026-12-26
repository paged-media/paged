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

//! The inks of a flat CMYK file, beside the RGB it is shown in (image ADR
//! 493).

use image_psd::PsdFile;

use crate::ingest::IngestError;
use crate::orient::{apply_orientation, orientation_of};

/// The inks of a flat CMYK file (JPEG, TIFF, or a PSD's merged image).
pub struct FlatInks {
    /// Its embedded CMYK profile.
    pub profile: Vec<u8>,
    /// `C M Y alpha`, straight, 255 = full ink, turned as the picture is.
    pub cmy: Vec<u8>,
    /// `K K K alpha`.
    pub k: Vec<u8>,
}

/// The inks [`decode_rgba8`](crate::ingest::decode_rgba8) converted, at 8 bits, so an edit and a commit
/// stay in them (image ADR 493). `None`: not CMYK, or no usable profile.
pub fn flat_inks(bytes: &[u8]) -> Result<Option<FlatInks>, IngestError> {
    let failed = |e: String| IngestError::Decode(e);
    let (profile, ink, width, height, orientation) = if bytes.starts_with(b"8BPS") {
        let file = PsdFile::parse(bytes).map_err(|e| failed(e.to_string()))?;
        let (image_psd::model::ColorMode::Cmyk, Some(icc)) =
            (file.header.color_mode, file.resources.icc_profile())
        else {
            return Ok(None);
        };
        let c = file.composite_cmyk8().map_err(|e| failed(e.to_string()))?;
        let ink: Vec<[u8; 5]> = c
            .cmyk
            .as_chunks::<4>()
            .0
            .iter()
            .enumerate()
            .map(|(i, p)| {
                [
                    p[0],
                    p[1],
                    p[2],
                    p[3],
                    c.alpha.as_ref().map_or(255, |a| a[i]),
                ]
            })
            .collect();
        (icc.to_vec(), ink, c.width, c.height, 1)
    } else {
        let info = paged_raster::probe(bytes).map_err(|e| failed(e.to_string()))?;
        if info.color_model != paged_raster::ColorModel::Cmyk {
            return Ok(None);
        }
        let Some(icc) = paged_raster::extract_icc_any(bytes) else {
            return Ok(None);
        };
        let img =
            paged_raster::decode(bytes, Default::default()).map_err(|e| failed(e.to_string()))?;
        if img.model != paged_raster::ColorModel::Cmyk {
            return Ok(None);
        }
        let data: Vec<u8> = match img.data {
            paged_raster::Samples::U8(v) => v,
            paged_raster::Samples::U16(v) => v
                .iter()
                .map(|&v| ((u32::from(v) + 128) / 257) as u8)
                .collect(),
            paged_raster::Samples::F32(_) => return Ok(None),
        };
        let n = if img.alpha == paged_raster::Alpha::None {
            4
        } else {
            5
        };
        let ink = data
            .chunks_exact(n)
            .map(|p| {
                let a = if n == 5 { p[4] } else { 255 };
                // Ink over alpha: divided out, as the RGB reading is.
                let c = |v: u8| match img.alpha {
                    paged_raster::Alpha::Associated if a > 0 => {
                        ((u32::from(v) * 255 + u32::from(a) / 2) / u32::from(a)).min(255) as u8
                    }
                    _ => v,
                };
                [c(p[0]), c(p[1]), c(p[2]), c(p[3]), a]
            })
            .collect();
        (icc, ink, img.width, img.height, info.orientation)
    };
    if !crate::cmyk::InkTransform::for_profile(Some(&profile)).is_managed() {
        return Ok(None);
    }
    let turned = |f: &dyn Fn(&[u8; 5]) -> [u8; 4]| {
        let plane = ink.iter().flat_map(f).collect();
        apply_orientation(plane, width, height, orientation_of(orientation)).0
    };
    Ok(Some(FlatInks {
        cmy: turned(&|p| [p[0], p[1], p[2], p[4]]),
        k: turned(&|p| [p[3], p[3], p[3], p[4]]),
        profile,
    }))
}
