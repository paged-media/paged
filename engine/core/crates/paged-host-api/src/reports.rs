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

//! A document's link report and missing-font report read off its model
//! alone (engine ADRs 1330, 1331): what a script inside one document (no
//! host) answers for `doc.links` and `doc.fonts`, and what preflight checks
//! there. A host reads both from disk ([`DocumentHost::links`],
//! [`DocumentHost::document_fonts`]); the model knows only what its build
//! drew: a link is `normal`, `missing` or `embedded`, never `outOfDate`, and
//! has no path, size or date; a font is `installed`, or `substituted` when
//! no registered face serves its family, with no origin or path.
//!
//! [`DocumentHost::links`]: crate::DocumentHost::links
//! [`DocumentHost::document_fonts`]: crate::DocumentHost::document_fonts

use paged_canvas::CanvasModel;

use crate::{DocumentFont, FontStatus, LinkInfo, LinkStatus};

/// The document's links as its build resolved them.
pub fn model_links(model: &CanvasModel) -> Vec<LinkInfo> {
    model
        .links()
        .into_iter()
        .map(|l| {
            let status = if l.embedded {
                LinkStatus::Embedded
            } else if l.status == "missing" {
                LinkStatus::Missing
            } else {
                LinkStatus::Normal
            };
            LinkInfo {
                id: format!("{}:{}", l.host_kind.to_ascii_lowercase(), l.host_self_id),
                name: l
                    .uri
                    .rsplit(['/', '\\'])
                    .next()
                    .unwrap_or_default()
                    .to_string(),
                drawn: l.status == "ok",
                uri: l.uri,
                path: None,
                status,
                size: None,
                modified: None,
                format: String::new(),
            }
        })
        .collect()
}

/// The fonts the document's text is set in, by family and asked style.
pub fn model_fonts(model: &CanvasModel) -> Vec<DocumentFont> {
    let summary = model.fonts();
    model
        .font_asks()
        .into_iter()
        .flat_map(|(family, runs, styles)| {
            let missing = summary.iter().any(|s| s.family == family && s.is_missing);
            styles.into_iter().map(move |style| DocumentFont {
                family: family.clone(),
                style: style.unwrap_or_else(|| "Regular".into()),
                status: if missing {
                    FontStatus::Substituted
                } else {
                    FontStatus::Installed
                },
                origin: None,
                path: None,
                postscript_name: None,
                runs,
            })
        })
        .collect()
}
