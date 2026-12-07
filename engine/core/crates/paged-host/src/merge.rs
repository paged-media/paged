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

//! Data merge on a document (engine ADR 1350): the data source read by
//! InDesign's rules, its records merged through the document's record
//! template by `paged-merge` (one undo step), and each image field's
//! picture embedded in its frame, read beside the data source. What `paged
//! data merge` does and a script's `doc.dataMerge(path)` reaches through
//! the application host.
//!
//! An image reference keeps its spelling as the link's URI (`red.png`, an
//! absolute path as given), so the merged document is the same whoever
//! reads the files; the bytes are read where the caller says
//! (`read_image`): beside the data source for a relative reference.

use paged_merge::{read_source, Records, SourceOptions};
pub use paged_merge::{DataMergeOptions, MergeReport};

use crate::error::{Error, Result};
use crate::link::{check_placeable, is_svg, place_bytes, place_svg};
use crate::session::DocSession;

/// Merge the data source `bytes` (named `name`: its extension picks the
/// delimiter) into the document. `read_image` answers an image
/// reference's bytes, or why it has none.
pub fn merge_source(
    session: &mut DocSession,
    bytes: &[u8],
    name: &str,
    options: &DataMergeOptions,
    read_image: &mut dyn FnMut(&str) -> std::result::Result<Vec<u8>, String>,
) -> Result<MergeReport> {
    let source = read_source(
        bytes,
        name,
        &SourceOptions {
            delimiter: options.delimiter,
            encoding: options.encoding,
        },
    )
    .map_err(|e| Error::invalid(format!("{name}: {e}")))?;
    let mut report = paged_merge::merge(session.model_mut()?, Records::Source(&source), options);
    if !report.ok {
        return Err(Error::invalid(format!(
            "the data merge failed: {}",
            report.diagnostics.join("; ")
        )));
    }
    let fit = options.fit.as_deref().unwrap_or("Proportionally");
    let images: Vec<(String, String)> = report
        .records
        .iter()
        .flat_map(|r| &r.frames)
        .filter_map(|f| Some((f.element.raw_id().to_string(), f.image.clone()?)))
        .collect();
    for (frame, uri) in images {
        let frame = format!("rectangle:{frame}");
        let bytes = match read_image(&uri) {
            Ok(b) => b,
            Err(why) => {
                report.diagnostics.push(format!("image {uri}: {why}"));
                continue;
            }
        };
        let path = std::path::Path::new(&uri);
        if let Err(e) = check_placeable(path) {
            report.diagnostics.push(format!("image {uri}: {e}"));
            continue;
        }
        if is_svg(path) {
            place_svg(session, &frame, bytes)?;
        } else {
            place_bytes(session, &frame, bytes, Some(fit), None)?;
        }
    }
    Ok(report)
}

/// Where a reference names a file: an absolute path as it is, a relative
/// one beside the data source.
pub fn beside(source_dir: &str, reference: &str) -> String {
    let reference = reference.strip_prefix("file://").unwrap_or(reference);
    if reference.starts_with('/') || source_dir.is_empty() {
        reference.to_string()
    } else if source_dir.ends_with('/') {
        format!("{source_dir}{reference}")
    } else {
        format!("{source_dir}/{reference}")
    }
}
