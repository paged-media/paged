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
//! A document as the module's rules ask about it
//! (`web_render::objects::Document`), and what they decide as the engine's
//! steps.

use paged_canvas::CanvasModel;
use paged_wire::{Address, ElementId, Mutation};
use web_render::json::Json;
use web_render::objects::{is_web_frame, Document, Item, MODULE};
use web_render::source::{document_envelope, source_ref, Source, Vars};

use crate::source::{
    self, bound_values, document_vars, frame_address, metadata, own_values, LABEL, PARTS,
};

/// The web frames of a document and its values, read as they are asked for.
pub struct Reading<'a>(pub &'a CanvasModel);

/// A page item as the module's sources name it.
pub fn element(item: &Item) -> Option<ElementId> {
    ElementId::parse(&item.address())
}

impl Reading<'_> {
    fn label(&self, id: &str) -> Option<Json> {
        Json::parse(source::label(self.0, id)?).filter(is_web_frame)
    }
}

fn item(id: &ElementId) -> Item {
    Item {
        kind: source::kind(id),
        id: id.raw_id().to_string(),
    }
}

impl Document for Reading<'_> {
    fn frames(&self) -> Vec<Item> {
        let found = source::labelled(self.0).into_iter();
        let shown = |id: &ElementId| self.label(id.raw_id()).is_some();
        found.filter(shown).map(|id| item(&id)).collect()
    }

    fn frame(&self, id: &str) -> Option<Item> {
        self.label(id)?;
        self.item(id)
    }

    fn source(&self, id: &str) -> Option<Source> {
        source::source(self.0, &frame_address(self.0, id)?)
    }

    fn in_part(&self, id: &str) -> bool {
        self.label(id).is_some_and(|l| source_ref(&l).is_some())
    }

    fn page(&self, id: &str) -> Option<u32> {
        source::page_number(self.0, &frame_address(self.0, id)?)
    }

    fn bound(&self, id: &str, source: &Source) -> Vars {
        let id = frame_address(self.0, id);
        id.map_or_else(Vars::new, |id| bound_values(self.0, &id, source))
    }

    fn values(&self) -> Vars {
        document_vars(self.0)
    }

    fn own_values(&self) -> Vars {
        own_values(self.0)
    }

    fn item(&self, id: &str) -> Option<Item> {
        frame_address(self.0, id).map(|id| item(&id))
    }

    fn page_id(&self, reference: Option<&str>) -> Option<String> {
        let mut pages = self.0.page_ids().map(|p| p.0.as_str());
        let page = match reference.map(Address::parse) {
            // Without an editor no page is the one shown.
            None => pages.next(),
            Some(Ok(Address::PageNumber { n })) => pages.nth(n.checked_sub(1)? as usize),
            Some(Ok(Address::Page { id })) => pages.find(|p| *p == id),
            Some(_) => None,
        };
        page.map(str::to_string)
    }
}

/// The step that has `frame` hold `source`, and the container part a large
/// source stands in, by its path: written first.
pub fn hold(source: &Source, frame: ElementId) -> (Mutation, Option<(String, Vec<u8>)>) {
    let stored = source.store();
    let set = Mutation::SetPluginMetadata {
        element_id: frame,
        key: LABEL.into(),
        value: Some(stored.label.to_ascii()),
        caller: Some(MODULE.into()),
    };
    let part = stored.part.map(|(at, text)| {
        let path = format!("{PARTS}{}", at.part_path());
        (path, text.into_bytes())
    });
    (set, part)
}

/// The step that gives the document `values` as its own.
pub fn set_values(model: &CanvasModel, values: &Vars) -> Mutation {
    let current = metadata(model).and_then(|text| Json::parse(&text));
    Mutation::SetDocumentMetadata {
        key: LABEL.into(),
        value: Some(document_envelope(current.as_ref(), values).to_string()),
        caller: Some(MODULE.into()),
    }
}

/// The web frame with the id `id`, where the document can read it.
pub fn web_frame(model: &CanvasModel, id: &str) -> Option<crate::WebFrame> {
    let id = frame_address(model, id)?;
    let source = source::source(model, &id)?;
    Some(crate::WebFrame { id, source })
}
