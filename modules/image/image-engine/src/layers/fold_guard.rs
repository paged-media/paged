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

//! What a fold does when the device refuses its work (image ADR 488).

use image_gpu::GpuContext;

use super::{fold, LayerStack, Plate};
use crate::ingest::IngestError;

impl LayerStack {
    /// The ink fold ([`composite_inks`](Self::composite_inks)), on the CPU
    /// when the device refuses it.
    pub(super) async fn fold_inks(
        &self,
        ctx: Option<&GpuContext>,
        plates: &[(usize, Plate)],
        depth: image_core::SampleDepth,
    ) -> Result<Option<crate::pixels::Pixels>, IngestError> {
        if let Some(ctx) = ctx {
            let inks = self.composite_inks(Some(ctx), plates, depth);
            if let Ok(px) = ctx.validated(inks).await {
                return px;
            }
            self.forget_fold();
        }
        self.composite_inks(None, plates, depth).await
    }

    /// The fold on the device: whole, or tile by tile past the device's
    /// limits (ADR 480). Work the device refuses is never a composite: the
    /// CPU folds it instead, and what the CPU cannot fold is an error that
    /// names both reasons, so the picture stays as it was.
    pub(super) async fn fold_on(
        &self,
        ctx: &GpuContext,
        plates: &[(usize, Plate)],
        depth: image_core::SampleDepth,
    ) -> Result<crate::pixels::Pixels, IngestError> {
        let folded = ctx
            .validated(async {
                match self.fold_tile_side(ctx) {
                    Some(side) => self.composite_tiled(Some(ctx), plates, depth, side).await,
                    None => self.composite_resident(ctx, plates, depth).await,
                }
            })
            .await;
        let refused = match folded {
            Ok(out) => return out,
            Err(e) => e,
        };
        self.forget_fold();
        self.composite_tiled(None, plates, depth, fold::CPU_TILE_SIDE)
            .await
            .map_err(|e| IngestError::Pipeline(format!("{refused}; without it: {e}")))
    }

    /// Drop every cached plate, checkpoint and result of the fold: they were
    /// made by work the device refused.
    pub(super) fn forget_fold(&self) {
        *self.fold.lock().expect("fold cache lock") = Default::default();
    }
}
