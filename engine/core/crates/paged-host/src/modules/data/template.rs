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

//! `exportDataMergeTemplate` (data ADR 559): the document as an InDesign Data
//! Merge template and its records, as bytes for the caller to write.

use std::io::{Cursor, Read as _};

use base64::Engine as _;
use data_core::Binding;
use data_session::datamerge::{fields_of, records, template, Part, PlacedAt, PlacedField};
use paged_merge::variable::NAME_PREFIX;
use serde_json::{json, Value};

use crate::data::live::{self, Live, Need};
use crate::export::export_idml;
use crate::modules::{failed, publish, Answer};
use crate::DocSession;

/// The document's data fields: its placeholder fields, in story order, then
/// its text variables.
pub(super) fn placed(doc: &DocSession, live: &Live) -> Answer<Vec<PlacedField>> {
    let model = doc.model().map_err(failed)?;
    let fields = model.document_placeholders().into_iter();
    let fields = fields.filter(|f| f.plugin == "media.paged.data");
    let mut placed: Vec<PlacedField> = fields
        .map(|f| PlacedField {
            binding: f.key,
            at: PlacedAt::Text {
                story: f.story_id,
                offset: f.offset,
                len: f.value.map_or(0, |v| v.chars().count() as u32),
            },
        })
        .collect();
    let variables = &model.scene().designmap.text_variables;
    let variable = |key: &str| {
        let name = format!("{NAME_PREFIX}{key}");
        variables.iter().find(|v| v.name.as_deref() == Some(&name))
    };
    for def in live.open.held.data.payload().bindings {
        let Binding::Variable { target, .. } = &def.binding else {
            continue;
        };
        let id = def.id.to_string();
        if let Some(v) = variable(target.as_str()).or_else(|| variable(&id)) {
            placed.push(PlacedField {
                binding: id,
                at: PlacedAt::Variable(v.self_id.clone()),
            });
        }
    }
    Ok(placed)
}

fn parts(package: Vec<u8>) -> anyhow::Result<Vec<Part>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(package))?;
    let mut parts = Vec::with_capacity(zip.len());
    for i in 0..zip.len() {
        let mut file = zip.by_index(i)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        parts.push((file.name()?.into_owned(), bytes));
    }
    Ok(parts)
}

/// Packed as InDesign packs IDML: `mimetype` first, as it is.
fn packed(parts: &[Part]) -> Result<Vec<u8>, paged_ocf::ZipError> {
    let mimetype = parts.iter().find(|(name, _)| name == "mimetype");
    let mimetype = mimetype.map_or(
        &b"application/vnd.adobe.indesign-idml-package"[..],
        |(_, b)| b,
    );
    let mut zip = paged_ocf::OcfZip::new(mimetype)?;
    for (name, bytes) in parts.iter().filter(|(name, _)| name != "mimetype") {
        zip.deflated(name, bytes)?;
    }
    zip.finish()
}

pub(super) fn export(doc: &mut DocSession) -> Answer<Value> {
    let name = publish::stem(doc).to_string();
    let idml = export_idml(doc, None).map_err(failed)?.bytes;
    live::read(doc, Need::Records, |doc, live| {
        let placed = placed(doc, live)?;
        let held = &mut live.open.held;
        let frames = held.facts.image.iter();
        let frames = frames.map(|(id, t)| (id.clone(), t.element_id.clone()));
        let fields = fields_of(&held.data, &placed, &frames.collect());
        let source = format!("{}.csv", fields.query.as_deref().unwrap_or("data"));
        let mut made = template(parts(idml).map_err(failed)?, &fields, &source);
        if made.fields.is_empty() {
            return Ok(json!({
                "ok": false,
                "reason": "no merge field: place a variable or image binding over a column, or \
                           type <<field>> into a frame",
                "fields": [],
                "skipped": made.skipped,
            }));
        }
        let query = fields.query.as_deref();
        let csv = records(&mut held.data, query, &made.fields).unwrap_or_else(|(header, why)| {
            let why = format!("the data rows could not be read: {why}");
            made.skipped.push(why);
            header
        });
        let idml = packed(&made.parts).map_err(failed)?;
        let text = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(json!({
            "ok": true,
            "fields": made.fields,
            "skipped": made.skipped,
            "fileName": format!("{name} (Data Merge).idml"),
            "idml": text(&idml),
            "csvName": source,
            "csv": text(&csv),
        }))
    })
}
