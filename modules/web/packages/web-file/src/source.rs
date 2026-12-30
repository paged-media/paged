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

//! What a document says about its web frames.

use std::collections::HashSet;

use paged_canvas::CanvasModel;
use paged_wire::ElementId;
use web_render::source::{document_values, Source, Vars, DOCUMENT_VALUES_PART};
use web_render::template::references_bound;

/// The label of a web frame, and of the module's values on the document.
pub const LABEL: &str = web_render::source::LABEL_KEY;

/// The folder of the module's parts in a container.
pub(crate) const PARTS: &str = "paged/media.paged.web/";

pub(crate) fn part(model: &CanvasModel, path: &str) -> Option<Vec<u8>> {
    model.get_paged_part(&format!("{PARTS}{path}"))
}

/// A frame that holds HTML.
#[derive(Debug, Clone)]
pub struct WebFrame {
    pub id: ElementId,
    pub source: Source,
}

/// The page item `raw` names, as an address.
pub(crate) fn frame_address(model: &CanvasModel, raw: &str) -> Option<ElementId> {
    [
        "rectangle",
        "textFrame",
        "oval",
        "polygon",
        "graphicLine",
        "group",
        "instance",
    ]
    .iter()
    .filter_map(|kind| ElementId::parse(&format!("{kind}:{raw}")))
    .find(|id| !model.element_geometry(std::slice::from_ref(id)).is_empty())
}

/// The kind of an item, as a source's flow chain names it.
pub(crate) fn kind(id: &ElementId) -> String {
    let address = id.to_address().unwrap_or_default();
    address.split(':').next().unwrap_or_default().to_string()
}

/// The page items with the module's label, in the order of the document.
pub(crate) fn labelled(model: &CanvasModel) -> Vec<ElementId> {
    let mut left: HashSet<String> = paged_renderer::import_losses::web_frames(model.scene())
        .into_iter()
        .collect();
    let mut out = Vec::new();
    if left.is_empty() {
        return out;
    }
    let mut nodes = model.scene_tree();
    nodes.reverse();
    while let Some(node) = nodes.pop() {
        if let Some(id) = node.id.filter(|id| left.remove(id.raw_id())) {
            out.push(id);
        }
        nodes.extend(node.children.into_iter().rev());
    }
    out
}

/// The web frames of a document, in its order, and the ids of those whose
/// source cannot be read.
pub fn web_frames(model: &CanvasModel) -> (Vec<WebFrame>, Vec<String>) {
    let (mut frames, mut unreadable) = (Vec::new(), Vec::new());
    for id in labelled(model) {
        match source(model, &id) {
            Some(source) => frames.push(WebFrame { id, source }),
            None => unreadable.push(id.raw_id().to_string()),
        }
    }
    (frames, unreadable)
}

/// The module's label on the page item `raw`.
pub(crate) fn label<'a>(model: &'a CanvasModel, raw: &str) -> Option<&'a str> {
    let spreads = &model.scene().spreads;
    let mut labels = spreads.iter().filter_map(|s| s.spread.labels.get(raw));
    let label = labels.find_map(|l| l.iter().find(|(key, _)| key == LABEL))?;
    Some(&label.1)
}

/// The HTML the frame `id` holds.
pub(crate) fn source(model: &CanvasModel, id: &ElementId) -> Option<Source> {
    let raw = id.raw_id();
    Source::load(label(model, raw)?, raw, |path| part(model, path))
}

/// The module's envelope in the document's metadata.
pub(crate) fn metadata(model: &CanvasModel) -> Option<String> {
    let entries = model.document_meta().plugin_metadata.into_iter().flatten();
    entries.filter(|e| e.key == LABEL).last().map(|e| e.value)
}

/// The values the document keeps itself.
pub(crate) fn own_values(model: &CanvasModel) -> Vars {
    document_values(metadata(model).as_deref(), || {
        part(model, DOCUMENT_VALUES_PART)
    })
}

/// The `doc.…` values: the document's name, its page count and its own.
/// Those of a data provider (`data.…`) stand in an editor's session.
pub(crate) fn document_vars(model: &CanvasModel) -> Vars {
    let meta = model.document_meta();
    let mut out: Vars = vec![
        ("doc.title".into(), meta.document_name),
        ("doc.pages".into(), meta.page_count.to_string()),
    ];
    let own = own_values(model).into_iter();
    let own = own.filter(|(key, _)| key != "title" && key != "pages");
    out.extend(own.map(|(key, value)| (format!("doc.{key}"), value)));
    out
}

/// The 1-based number of the page `id` is on.
pub(crate) fn page_number(model: &CanvasModel, id: &ElementId) -> Option<u32> {
    let geometry = model.element_geometry(std::slice::from_ref(id));
    let page = geometry.first()?.page_id.as_ref()?;
    let at = model.page_ids().position(|id| id == page)?;
    u32::try_from(at + 1).ok()
}

/// The values from outside a source on the frame `id`, where it names any.
pub(crate) fn bound_values(model: &CanvasModel, id: &ElementId, source: &Source) -> Vars {
    if !references_bound(&source.html, &source.css) {
        return Vars::new();
    }
    let mut out = document_vars(model);
    if let Some(n) = page_number(model, id) {
        out.push(("frame.page".into(), n.to_string()));
    }
    out
}
