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

//! Data merge on a host (engine ADR 1350): [`DocumentHost::data_merge`]'s
//! one body. The data source is read from the host's sandbox by InDesign's
//! rules, its records merged through the document's record template by
//! `paged-merge` (one undo step), and each image field's picture placed into
//! its frame by the host's own `place`, read beside the data source. An
//! image reference keeps its spelling as the link's URI, so the merged
//! document is the same whichever host reads the files.

use paged_merge::{read_source, DataMergeOptions, Records, SourceOptions};

use crate::{DocHandle, DocumentHost, HostError, HostErrorKind, PlaceOptions, VPath};

/// Where a reference names a file: an absolute path as it is, a relative
/// one beside the data source in `dir`.
pub fn beside(dir: &VPath, reference: &str) -> Result<VPath, HostError> {
    let reference = reference.strip_prefix("file://").unwrap_or(reference);
    if reference.starts_with('/') {
        VPath::parse(reference)
    } else {
        dir.join(reference)
    }
}

/// See [`DocumentHost::data_merge`].
pub fn merge_source<H: DocumentHost + ?Sized>(
    host: &mut H,
    doc: DocHandle,
    source: &VPath,
    options: &DataMergeOptions,
) -> Result<serde_json::Value, HostError> {
    let bytes = host.fs().read(source)?;
    let name = source.file_name().unwrap_or("source.csv").to_string();
    let read = read_source(
        &bytes,
        &name,
        &SourceOptions {
            delimiter: options.delimiter,
            encoding: options.encoding,
        },
    )
    .map_err(|e| HostError::new(HostErrorKind::Invalid, format!("{source}: {e}")))?;
    let mut report = paged_merge::merge(host.model(doc)?, Records::Source(&read), options);
    if !report.ok {
        return Err(HostError::new(
            HostErrorKind::Invalid,
            format!("the data merge failed: {}", report.diagnostics.join("; ")),
        ));
    }
    let dir = source.parent().unwrap_or_else(VPath::root);
    let fit = options
        .fit
        .clone()
        .unwrap_or_else(|| "Proportionally".to_string());
    let images: Vec<(String, String)> = report
        .records
        .iter()
        .flat_map(|r| &r.frames)
        .filter_map(|f| Some((f.element.raw_id().to_string(), f.image.clone()?)))
        .collect();
    for (frame, uri) in images {
        let placed = beside(&dir, &uri).and_then(|path| {
            host.place(
                doc,
                &format!("rectangle:{frame}"),
                &path,
                &PlaceOptions {
                    fit: Some(fit.clone()),
                    ..Default::default()
                },
            )
        });
        if let Err(e) = placed {
            report
                .diagnostics
                .push(format!("image {uri}: {}", e.message));
        }
    }
    serde_json::to_value(report).map_err(|e| HostError::new(HostErrorKind::Engine, e.to_string()))
}
