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

/// The web frames of a document and those whose source cannot be read.
pub fn web_frames(model: &CanvasModel) -> (Vec<WebFrame>, Vec<String>) {
    let (mut frames, mut unreadable) = (Vec::new(), Vec::new());
    for raw in paged_renderer::import_losses::web_frames(model.scene()) {
        let read = frame_address(model, &raw).and_then(|id| Some((source(model, &id)?, id)));
        match read {
            Some((source, id)) => frames.push(WebFrame { id, source }),
            None => unreadable.push(raw),
        }
    }
    (frames, unreadable)
}

/// The HTML the frame `id` holds.
pub(crate) fn source(model: &CanvasModel, id: &ElementId) -> Option<Source> {
    let raw = id.raw_id();
    let spreads = &model.scene().spreads;
    let mut labels = spreads.iter().filter_map(|s| s.spread.labels.get(raw));
    let label = labels.find_map(|l| l.iter().find(|(key, _)| key == LABEL))?;
    Source::load(&label.1, raw, |path| part(model, path))
}

/// The values from outside a source, where it names any: the document's
/// name, page count and own values, and the number of the frame's page. The
/// values of a data provider (`data.…`) stand in an editor's session.
pub(crate) fn bound_values(model: &CanvasModel, frame: &WebFrame) -> Vars {
    if !references_bound(&frame.source.html, &frame.source.css) {
        return Vars::new();
    }
    let meta = model.document_meta();
    let envelope = meta.plugin_metadata.iter().flatten();
    let mut envelope = envelope
        .filter(|e| e.key == LABEL)
        .map(|e| e.value.as_str());
    let own = document_values(envelope.next_back(), || part(model, DOCUMENT_VALUES_PART));
    let mut out: Vars = vec![
        ("doc.title".into(), meta.document_name.clone()),
        ("doc.pages".into(), meta.page_count.to_string()),
    ];
    for (key, value) in own {
        if key != "title" && key != "pages" {
            out.push((format!("doc.{key}"), value));
        }
    }
    let geometry = model.element_geometry(std::slice::from_ref(&frame.id));
    let page = geometry.first().and_then(|g| g.page_id.as_ref());
    if let Some(at) = page.and_then(|p| model.page_ids().position(|id| id == p)) {
        out.push(("frame.page".into(), (at + 1).to_string()));
    }
    out
}
