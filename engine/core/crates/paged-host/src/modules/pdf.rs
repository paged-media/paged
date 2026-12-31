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
//! The PDF module's commands on artwork: what a PDF or an Illustrator file
//! is, a page of one as page items, and a frame that shows one turned into
//! them (publish ADR 662). What goes where is `pdf_import::command`'s, one
//! answer for the editor and here.

mod fields;

use std::sync::LazyLock;

use paged_canvas::channel::HostObjectError;
use paged_mutate::{PropertyPath, Value as Property};
use paged_wire::{ElementId, PageId};
use pdf_import::command::{self, PlacedFrame, Planned, Refused};
use pdf_import::vectors;
use serde_json::{json, Map, Value};

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::{failed, invalid, refused, unknown, values, Answer, Module, Object, Op, Read};
use crate::link::{paste_pdf, PastedPdf};
use crate::DocSession;

macro_rules! bundle {
    ($file:literal) => {
        (
            $file,
            include_str!(concat!(
                "../../../../../../modules/publish/packages/pdf-bundle/",
                $file
            )),
        )
    };
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        bundle!("manifest.json").1,
        &[
            bundle!("schema/import-pdf.args.json"),
            bundle!("schema/import-pdf.result.json"),
            bundle!("schema/inspect-pdf.args.json"),
            bundle!("schema/inspect-pdf.result.json"),
            bundle!("schema/choose-page.args.json"),
            bundle!("schema/choose-page.result.json"),
            bundle!("schema/place-vectors.args.json"),
            bundle!("schema/place-vectors.result.json"),
            bundle!("schema/convert-placed.args.json"),
        ],
    )
});

pub(super) struct Pdf;

fn refusal(r: Refused) -> HostObjectError {
    refused(r.code, r.reason)
}

/// The arguments `args` as the module's own type, its file's bytes apart.
fn typed<T: serde::de::DeserializeOwned>(args: Map<String, Value>) -> Answer<T> {
    serde_json::from_value(Value::Object(args)).map_err(|e| invalid(e.to_string()))
}

fn bytes_of(args: &mut Map<String, Value>) -> Answer<Vec<u8>> {
    let bytes = args.remove("bytes");
    let bytes = bytes.as_ref().and_then(Value::as_str).unwrap_or_default();
    values::base64_of(bytes).ok_or_else(|| invalid("bytes is not base64"))
}

/// An id, which may be written as an address (a page's, `#2` by its number).
fn id_of(args: &mut Map<String, Value>, name: &str) -> Option<String> {
    let id = args.remove(name)?;
    let id = id.as_str()?;
    Some(id.split_once(':').map_or(id, |(_, id)| id).to_string())
}

/// `placeVectors`: a page of a file on a page of the document.
fn place_vectors(doc: &mut DocSession, mut args: Map<String, Value>) -> Answer<Value> {
    let bytes = bytes_of(&mut args)?;
    let wanted = id_of(&mut args, "pageId");
    let pages = doc.model().map_err(failed)?.pages();
    let page = match &wanted {
        Some(id) => pages
            .iter()
            .enumerate()
            .find(|(i, p)| p.self_id == *id || *id == format!("#{}", i + 1))
            .map(|(_, p)| p)
            .ok_or_else(|| invalid(format!("page {id} is not in the document")))?,
        None => pages
            .first()
            .ok_or_else(|| failed("the document has no page to place onto"))?,
    };
    let on = (PageId(page.self_id.clone()), page.size_pt.map(f64::from));
    let planned = command::place_request(&bytes, &typed(args)?, on.1).map_err(refusal)?;
    paste(doc, &bytes, planned, on.0, None)
}

/// `convertPlacedToVectors`: the page a frame shows, as page items in its
/// place.
fn convert_placed(doc: &mut DocSession, mut args: Map<String, Value>) -> Answer<Value> {
    // Without an editor nothing is selected.
    let id = id_of(&mut args, "elementId").ok_or_else(|| failed(command::SELECT_ONE))?;
    let mut frame: PlacedFrame = typed(args)?;
    let model = doc.model().map_err(failed)?;
    let kinds = [
        ElementId::Rectangle(id.clone()),
        ElementId::Oval(id.clone()),
        ElementId::Polygon(id.clone()),
    ];
    let shows = model.element_geometry(&kinds).into_iter().next();
    let shows = shows.filter(|g| g.has_image);
    let Some((shows, page)) = shows.and_then(|g| Some((g.clone(), g.page_id?))) else {
        return Err(failed(command::NOT_PLACED));
    };
    let bytes = model.placed_asset_bytes(&id);
    let (.., bytes) = bytes.ok_or_else(|| failed(command::NO_BYTES))?;
    frame.bounds = shows.bounds.map(f64::from);
    frame.item_transform = shows.item_transform.map(|m| m.map(f64::from));
    let link = model.links().into_iter().find(|l| l.host_self_id == id);
    let image = link.and_then(|l| l.image_transform);
    frame.image_transform = image.map(|m| m.map(f64::from));
    let shown = model.element_properties(&shows.id).and_then(|p| {
        let of_page =
            |e: &paged_canvas::channel::PropertyEntry| e.path == PropertyPath::FramePdfPage;
        p.entries.into_iter().find(of_page)?.value
    });
    if let Some(Property::Length(page)) = shown {
        frame.page = page.map(f64::from);
    }
    let planned = command::convert_request(&bytes, &frame).map_err(refusal)?;
    paste(doc, &bytes, planned, page, Some(id))
}

fn paste(
    doc: &mut DocSession,
    bytes: &[u8],
    planned: Planned,
    page: PageId,
    instead_of: Option<String>,
) -> Answer<Value> {
    let PastedPdf {
        art,
        root,
        outlined,
    } = paste_pdf(doc, bytes, planned.request, page, instead_of).map_err(refusal)?;
    let mut answer = command::answer(&planned.info, &art, &outlined);
    if let Some(root) = root {
        answer["root"] = json!(root);
    }
    Ok(answer)
}

impl Module for Pdf {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[
            (
                "importPdf",
                "it puts another document in the editor's window; a program opens a file by \
                 its path (`paged.open`, or the document a `paged` command names)",
            ),
            (
                "choosePage",
                "it asks a person in the editor's import panel; `placeVectors` takes the page",
            ),
        ]
    }

    fn get(&self, _: &mut DocSession, object: &Object, _: &str) -> Answer<Read> {
        Err(unknown(format!(
            "this module has no {} objects",
            object.kind
        )))
    }

    fn list(&self, _: &mut DocSession, _: &str, _: Option<&str>) -> Answer<Vec<String>> {
        Ok(Vec::new())
    }

    fn write(&self, _: &mut DocSession, _: &[Op]) -> Answer<Vec<String>> {
        Err(unknown("this module has no objects"))
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(
        &self,
        doc: &mut DocSession,
        name: &str,
        mut args: Map<String, Value>,
    ) -> Answer<Value> {
        match name {
            "inspectPdf" => {
                let bytes = bytes_of(&mut args)?;
                let info = vectors::inspect(&bytes).map_err(|e| refusal(e.into()))?;
                Ok(json!(info))
            }
            "placeVectors" => place_vectors(doc, args),
            "convertPlacedToVectors" => convert_placed(doc, args),
            other => Err(failed(format!("{other} has no native implementation"))),
        }
    }
}
