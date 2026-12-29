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

//! The engine's diagnostic reads (engine ADR 1323): the wire requests that
//! only answer, asked through a document's session. `paged read` sends each
//! of its subcommands through [`read`], and a script's `paged.read(request)`
//! reaches the same function through the host, so the two answer the same
//! reply, byte for byte.

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};

use crate::error::{Error, Result};
use crate::session::DocSession;

/// Whether `kind` is one of the reads: a request that changes nothing.
pub fn is_read(kind: &MainToWorkerKind) -> bool {
    use MainToWorkerKind as K;
    matches!(
        kind,
        K::RequestLayers
            | K::RequestCollection { .. }
            | K::RequestFrameChain { .. }
            | K::RequestStoryContent { .. }
            | K::ExportText { .. }
            | K::RequestStyleProperties { .. }
            | K::RequestDocumentPlaceholders
            | K::RequestColorPreview { .. }
            | K::RequestColorCompute { .. }
            | K::RequestGradientDetail { .. }
            | K::RequestElementProperties { .. }
            | K::ExportElements { .. }
            | K::RequestElementGeometry { .. }
            | K::RequestGroupLeaves { .. }
            | K::RequestPathAnchors { .. }
            | K::RequestTextOutlines { .. }
            | K::RequestSnapPoint { .. }
            | K::RequestPlanarRegions { .. }
            | K::RequestMeasureText { .. }
            | K::RequestPlacedAssetBytes { .. }
            | K::RequestFontFaceBytes { .. }
            | K::ExportSwatchLibrary { .. }
            | K::RequestDocumentMeta
            | K::ReadPagedPart { .. }
            | K::ListPagedParts { .. }
            // Engine ADR 1389 — provenance, style impact, X-Ray (its
            // overset lines) and a write's dry run answer without writing.
            | K::RequestProvenance(_)
            | K::RequestStyleImpact(_)
            // Engine ADR 1390 — the lookups and a page removal's consequences.
            | K::RequestLookup(_)
            | K::RequestPageDeleteConsequences { .. }
            | K::RequestExplain { .. }
            | K::RequestPreview(_)
            // Engine ADR 1391 — the inks at a point, off the plate view.
            | K::RequestInkAt { .. }
    )
}

/// Ask the session one read; anything else is refused.
pub fn read(session: &mut DocSession, kind: MainToWorkerKind) -> Result<WorkerToMainKind> {
    if !is_read(&kind) {
        let name = serde_json::to_value(&kind)
            .ok()
            .and_then(|v| v.get("kind").and_then(|k| k.as_str()).map(str::to_string))
            .unwrap_or_default();
        return Err(Error::invalid(format!(
            "{name} is not one of the engine's reads"
        )));
    }
    session.send(kind)
}
