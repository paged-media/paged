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

//! Engine ADR 1394 — a style's export tagging written: a paragraph style's
//! PDF tag, a character style's tag and class for an export type (EPUB,
//! which is EPUB and HTML, or PDF). The read is the `exportTags` lookup.

use paged_model::export_tag::ExportTagMap;
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, Operation};

/// Set style `style_id`'s export tag for `export_type` to `tag` and
/// `class`; no tag and no class remove the mapping (the exporter's default
/// then). Its inverse is the same op with what was there before.
pub(super) fn apply_set_style_export_tag(
    doc: &mut Document,
    style_id: &str,
    export_type: &str,
    tag: Option<&str>,
    class: Option<&str>,
) -> Result<AppliedOperation, OperationError> {
    let tag = tag.filter(|t| !t.is_empty());
    let class = class.filter(|c| !c.is_empty());
    let refused = |reason: &str| OperationError::InvalidValue {
        node: super::layer::style_node_marker(style_id),
        path: crate::PropertyPath::ParagraphStylePdfExportTag,
        reason: reason.to_string(),
    };
    if !matches!(export_type, "PDF" | "EPUB") {
        return Err(refused("the export type is PDF or EPUB"));
    }
    let styles = &mut doc.styles;
    let (prior_tag, prior_class) = if let Some(p) = styles.paragraph_styles.get_mut(style_id) {
        if export_type != "PDF" || class.is_some() {
            return Err(refused("a paragraph style's tag is its PDF tag"));
        }
        let prior = std::mem::replace(&mut p.pdf_export_tag, tag.map(str::to_string));
        (prior, None)
    } else if let Some(c) = styles.character_styles.get_mut(style_id) {
        let at = c
            .export_tags
            .iter()
            .position(|m| m.export_type == export_type);
        let prior = at.map(|i| c.export_tags.remove(i));
        if tag.is_some() || class.is_some() {
            let map = ExportTagMap {
                export_type: export_type.to_string(),
                tag: tag.unwrap_or_default().to_string(),
                class: class.map(str::to_string),
            };
            let i = at.unwrap_or(c.export_tags.len()).min(c.export_tags.len());
            c.export_tags.insert(i, map);
        }
        match prior {
            Some(m) => ((!m.tag.is_empty()).then_some(m.tag), m.class),
            None => (None, None),
        }
    } else {
        return Err(OperationError::NodeNotFound(
            super::layer::style_node_marker(style_id),
        ));
    };
    let op = |tag: Option<String>, class: Option<String>| Operation::SetStyleExportTag {
        style_id: style_id.to_string(),
        export_type: export_type.to_string(),
        tag,
        class,
    };
    Ok(AppliedOperation {
        op: op(tag.map(str::to_string), class.map(str::to_string)),
        inverse: op(prior_tag, prior_class),
        // Tags are read by an export; nothing on the page changes.
        invalidation: InvalidationHint::default(),
    })
}
