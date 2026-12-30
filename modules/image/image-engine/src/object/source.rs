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

//! Pictures handed to a write: bytes beside it, a data: URL or base64 text.

use std::borrow::Cow;

use base64::Engine as _;
use serde_json::Value;

use crate::ingest::DecodedImage;

/// The byte values of a write's operations, which name them
/// `{ "$bytes": index }`.
pub type Blobs<'a> = &'a [Vec<u8>];

const WHAT: &str = "a pixel source is bytes, a data: URL or base64 text";

/// The bytes `value` carries.
pub(super) fn bytes<'a>(value: &Value, blobs: Blobs<'a>) -> Result<Cow<'a, [u8]>, String> {
    if let Some(i) = value["$bytes"].as_u64() {
        let blob = blobs.get(i as usize).ok_or(WHAT)?;
        return Ok(Cow::Borrowed(blob));
    }
    let text = value.as_str().ok_or(WHAT)?;
    let payload =
        match text.strip_prefix("data:") {
            Some(rest) => {
                let (head, payload) = rest.split_once(',').unwrap_or((rest, ""));
                if !head.to_ascii_lowercase().ends_with(";base64") {
                    return Err("a data: URL source must be base64".into());
                }
                payload
            }
            None if text.contains("://") => return Err(
                "loading an image from a network URL is not supported; pass the bytes, a data: \
                 URL or base64 text"
                    .into(),
            ),
            None => text,
        };
    let engine = base64::engine::general_purpose::STANDARD;
    let decoded = engine.decode(payload.trim()).map_err(|_| WHAT)?;
    Ok(Cow::Owned(decoded))
}

/// The picture `value` carries.
pub(super) fn picture(value: &Value, blobs: Blobs<'_>) -> Result<DecodedImage, String> {
    crate::ingest::decode_rgba8(&bytes(value, blobs)?)
        .map_err(|e| format!("the source does not decode: {}", super::why(e)))
}

/// Rec. 601 luma of a straight RGBA8 pixel, 0 to 255.
pub(super) fn luminance(p: &[u8; 4]) -> f64 {
    0.299 * f64::from(p[0]) + 0.587 * f64::from(p[1]) + 0.114 * f64::from(p[2])
}
