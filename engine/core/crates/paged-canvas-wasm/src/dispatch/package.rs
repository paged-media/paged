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

//! The package's reads: the IDML export with its links, and (v92, engine
//! ADR 1392) the package plan built on it.

use super::*;

/// `ExportIdml`. W3.B2 — one-shot IDML save-back. The carry-through
/// writer is cheap (patch the model-owned entries, copy the rest
/// verbatim) so there's no session loop like the PDF export. With a
/// `link_base` the placed images' URIs are rebased under it and the files
/// to write there ride back in `links` (bytes inline).
pub(super) fn export_idml(
    model: Option<&CanvasModel>,
    link_base: Option<String>,
) -> WorkerToMainKind {
    let Some(m) = model else {
        return WorkerToMainKind::ExportIdmlFailed {
            error: "no document loaded".into(),
        };
    };
    // Engine ADR 1396 — the session's export permission.
    if let Some(error) = m.export_refusal() {
        return WorkerToMainKind::ExportIdmlFailed { error };
    }
    match m.export_idml_with_links(link_base.as_deref()) {
        Ok((bytes, links)) => WorkerToMainKind::IdmlExported {
            idml_bytes: bytes.into(),
            // v58 (C-28) — a lossy IDML save is never silent: paged-native
            // constructs the writer could not carry ride back with the
            // bytes.
            lost: m.idml_export_losses_with_links(link_base.as_deref()),
            links: links
                .into_iter()
                .map(|l| paged_canvas::channel::ExportedLinkWire {
                    file_name: l.file_name,
                    source_uri: l.source_uri,
                    has_bytes: l.bytes.is_some(),
                    bytes: paged_canvas::channel::ByteBuf(l.bytes.unwrap_or_default()),
                })
                .collect(),
        },
        Err(e) => WorkerToMainKind::ExportIdmlFailed {
            error: e.to_string(),
        },
    }
}

/// `RequestPackagePlan`: the package of the open document. A failed export
/// answers as the IDML export's does.
pub(super) fn package_plan(
    model: Option<&CanvasModel>,
    query: paged_canvas::package_plan::PackagePlanQuery,
) -> WorkerToMainKind {
    let Some(m) = model else {
        return WorkerToMainKind::MutationFailed {
            error: WorkerError::NoDocument,
        };
    };
    match m.package_plan(query, PROTOCOL_VERSION.0) {
        Ok(plan) => WorkerToMainKind::PackagePlan(Box::new(plan)),
        Err(e) => WorkerToMainKind::ExportIdmlFailed {
            error: e.to_string(),
        },
    }
}
