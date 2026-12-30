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

//! The picture a frame holds of a layer stack.

use image_core::SampleDepth;
use image_gpu::GpuContext;

use crate::export::{cmyk_tiff, export, ExportSpec, Rgba};
use crate::ingest::IngestError;
use crate::layers::LayerStack;

/// The picture of `stack` where a PNG in sRGB would change its colours
/// (image ADR 493): a CMYK document's inks as a CMYK TIFF in its profile, an
/// RGB document in a space of its own as a PNG that carries it. `None`: any
/// other document.
pub async fn own_space_picture(
    stack: &LayerStack,
    ctx: Option<&GpuContext>,
    ppi: Option<f64>,
) -> Result<Option<Vec<u8>>, IngestError> {
    let size = (stack.width(), stack.height());
    if let Some(inks) = stack.composite_cmyk(ctx).await? {
        let sixteen = stack.depth() == SampleDepth::U16;
        let profile = stack.mode().profile.as_deref();
        return cmyk_tiff(&inks, size, sixteen, profile, ppi).map(Some);
    }
    let Some(own) = stack.mode().rgb_profile() else {
        return Ok(None);
    };
    let px = stack.composite_px(ctx, None).await?;
    let spec = ExportSpec {
        sixteen: false,
        keep_metadata: false,
        rgb_profile: Some(own.to_vec()),
        ..ExportSpec::save_back(paged_raster::EncodeFormat::Png, 90, ppi)
    };
    let done = export(Rgba::U8(&px.to_rgba8()), size.0, size.1, &spec, None)?;
    Ok(Some(done.bytes))
}

/// The picture a frame shows of `stack`: in the document's own space, else
/// an sRGB PNG at `ppi`.
pub async fn frame_picture(
    stack: &LayerStack,
    ctx: Option<&GpuContext>,
    ppi: Option<f32>,
) -> Result<Vec<u8>, IngestError> {
    if let Some(own) = own_space_picture(stack, ctx, ppi.map(f64::from)).await? {
        return Ok(own);
    }
    let rgba = stack.composite(ctx, None).await?;
    let format = crate::saveback::RasterFormat::Png;
    let png = crate::saveback::encode_rgba8(&rgba, stack.width(), stack.height(), format)?;
    Ok(match ppi {
        Some(ppi) => crate::readouts::stamp_ppi(&png, ppi),
        None => png,
    })
}
