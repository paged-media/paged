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

//! The document's workbook in its container: the parts the editor's sheet
//! module reads and writes (sheet ADR 519, 534, 535, 539).
//!
//! `workbook.xlsx` is the workbook as it was opened or last saved by the
//! editor's grid. A write by address or command leaves it alone: it stores a
//! version beside it, named by its hash, and the document's label says which
//! version is current. So the document's undo takes a write back, and the
//! editor opens what was written here.

use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
use paged_fmt::js_json::js_json;
use paged_pixel::fnv1a_32;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sheet_file::objects::version::Version;
use sheet_file::page::binding::{next_workbook, BINDING_KEY};
use sheet_file::page::content::PageContent;

use crate::error::{Error, Result};

const PREFIX: &str = "paged/media.paged.sheet/";
const WORKBOOK: &str = "workbook.xlsx";
const NAME: &str = "workbook.name";
/// The slots of the charts deleted from the workbook, whose bytes no longer
/// have them: the others keep the numbers the pages name them by.
const CHART_SLOTS: &str = "workbook.chart-slots.json";
/// The filter views, which belong to the workbook and are not in its file.
const FILTER_VIEWS: &str = "filter-views.json";
/// The label the workbook goes on from: an edit in the grid moves the
/// workbook and not the label.
const BASE: &str = "workbook.version.json";
/// Which of the document's workbooks it is, for one that took another's
/// place (sheet ADR 543).
const NUMBER: &str = "workbook.number";
/// Where the cells come from, for a workbook made of a dataset or a table.
const DATASET: &str = "dataset.json";
/// The module's id, as the engine's metadata gate knows the writer.
const CALLER: &str = "media.paged.sheet";

/// The workbook a document keeps.
pub(super) struct Kept {
    pub bytes: Vec<u8>,
    pub name: String,
    pub more: More,
    /// Which of the document's workbooks it is; none for the first.
    pub number: Option<u32>,
}

/// What the workbook file does not hold.
pub(super) enum More {
    /// It is the version the document's label names; its meta.
    Version(String),
    /// It is `workbook.xlsx`; the slots of its deleted charts.
    Slots(Vec<u32>),
}

/// `workbook.xlsx`, if the document keeps a workbook.
pub(super) fn base(model: &CanvasModel) -> Option<&[u8]> {
    part(model, WORKBOOK)
}

fn part<'a>(model: &'a CanvasModel, name: &str) -> Option<&'a [u8]> {
    model.paged_part(&format!("{PREFIX}{name}"))
}

/// A part that says which bytes it belongs to (`of`), when it is these.
fn beside<T: serde::de::DeserializeOwned>(
    model: &CanvasModel,
    name: &str,
    bytes: &[u8],
) -> Option<T> {
    let v: Value = serde_json::from_slice(part(model, name)?).ok()?;
    if v["of"] != key(bytes).as_str() {
        return None;
    }
    serde_json::from_value(v).ok()
}

/// What a part written beside the workbook says it belongs to.
fn key(bytes: &[u8]) -> String {
    format!("{}:{:x}", bytes.len(), fnv1a_32(bytes))
}

/// The document's label: the module's data on the document itself.
fn data(model: &CanvasModel) -> serde_json::Map<String, Value> {
    let labels = &model.scene().designmap.labels;
    let value = labels.iter().find(|(k, _)| k == BINDING_KEY);
    let value = value.and_then(|(_, v)| serde_json::from_str::<Value>(v).ok());
    match value.map(|mut v| v["data"].take()) {
        Some(Value::Object(data)) => data,
        _ => serde_json::Map::new(),
    }
}

/// The version of the workbook the document names.
pub(super) fn label(model: &CanvasModel) -> Option<String> {
    data(model).get("wb")?.as_str().map(str::to_string)
}

/// What makes the version `hash` the document's.
pub(super) fn name_version(model: &CanvasModel, hash: &str) -> Mutation {
    #[derive(Serialize)]
    struct Label {
        v: u32,
        data: serde_json::Map<String, Value>,
    }
    let mut data = data(model);
    data.insert("wb".into(), hash.into());
    Mutation::SetDocumentMetadata {
        key: BINDING_KEY.into(),
        value: Some(js_json(&Label { v: 1, data })),
        caller: Some(CALLER.into()),
    }
}

/// The document's workbook: the version its label names, or `workbook.xlsx`
/// when that goes on from it (or there is none).
pub(super) fn read(model: &CanvasModel) -> Option<Kept> {
    #[derive(Deserialize)]
    struct Slots {
        slots: Vec<u32>,
    }
    #[derive(Deserialize)]
    struct GoesOnFrom {
        label: String,
    }
    #[derive(Deserialize)]
    struct Meta {
        name: String,
        #[serde(default)]
        workbook: Option<u32>,
    }
    let bytes = base(model)?;
    let from: Option<GoesOnFrom> = beside(model, BASE, bytes);
    let named = label(model).filter(|l| from.is_none_or(|from| from.label != *l));
    let stored = named.and_then(|hash| {
        let xlsx = part(model, &version_part(&hash, "xlsx"))?;
        let meta = String::from_utf8(part(model, &version_part(&hash, "json"))?.to_vec()).ok()?;
        let said: Meta = serde_json::from_str(&meta).ok()?;
        Some(Kept {
            bytes: xlsx.to_vec(),
            name: said.name,
            more: More::Version(meta),
            number: said.workbook,
        })
    });
    if stored.is_some() {
        return stored;
    }
    let slots: Option<Slots> = beside(model, CHART_SLOTS, bytes);
    Some(Kept {
        more: More::Slots(slots.map(|s| s.slots).unwrap_or_default()),
        bytes: bytes.to_vec(),
        name: part(model, NAME).map_or_else(
            || WORKBOOK.to_string(),
            |n| String::from_utf8_lossy(n).into_owned(),
        ),
        number: number(model),
    })
}

/// The number `workbook.xlsx` has.
fn number(model: &CanvasModel) -> Option<u32> {
    let n: u32 = std::str::from_utf8(part(model, NUMBER)?)
        .ok()?
        .parse()
        .ok()?;
    Some(n).filter(|n| *n > 1)
}

/// The number of the workbook that takes the place of the document's.
pub(super) fn next_number(model: &CanvasModel) -> Option<u32> {
    let held = read(model).map(|kept| kept.number);
    let items = super::place::stamped(model);
    next_workbook(held, items.iter().map(|i| &*i.value))
}

fn version_part(hash: &str, extension: &str) -> String {
    format!("versions/{hash}.{extension}")
}

/// Store a version of the workbook.
pub(super) fn store(model: &mut CanvasModel, v: &Version) -> Result<()> {
    write(model, &version_part(&v.hash, "xlsx"), v.xlsx.clone())?;
    write(
        model,
        &version_part(&v.hash, "json"),
        v.meta.clone().into_bytes(),
    )
}

/// The dataset or table the workbook was made from.
pub(super) fn data_source(model: &CanvasModel) -> Option<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Link {
        provider_id: String,
    }
    beside::<Link>(model, DATASET, base(model)?).map(|l| l.provider_id)
}

/// Keep the workbook `bytes`, the file `name`, in place of the document's.
/// The other parts name the bytes they belong to, but for the filter views,
/// which go with the workbook that had them.
pub(super) fn keep(
    model: &mut CanvasModel,
    bytes: &[u8],
    name: &str,
    number: Option<u32>,
) -> Result<()> {
    if base(model).is_some_and(|held| held != bytes) {
        model
            .delete_paged_part_as(None, &format!("{PREFIX}{FILTER_VIEWS}"))
            .map_err(Error::engine)?;
    }
    // A document whose label names a version of the workbook before keeps the
    // label: this one goes on from it.
    if let Some(label) = label(model) {
        #[derive(Serialize)]
        struct GoesOnFrom {
            label: String,
            loaded: Option<String>,
            of: String,
        }
        let from = GoesOnFrom {
            label,
            loaded: None,
            of: key(bytes),
        };
        let from = serde_json::to_vec(&from).map_err(|e| Error::engine(e.to_string()))?;
        write(model, BASE, from)?;
    }
    if number.is_some() || part(model, NUMBER).is_some() {
        let number = number.unwrap_or(1).to_string();
        write(model, NUMBER, number.into_bytes())?;
    }
    write(model, WORKBOOK, bytes.to_vec())?;
    write(model, NAME, name.as_bytes().to_vec())
}

/// Keep what a placed table shows, for the refresh that compares it with the
/// workbook then.
pub(super) fn remember(model: &mut CanvasModel, shown: &PageContent) -> Result<()> {
    let name = format!("placements/{}.json", shown.hash());
    write(model, &name, shown.json().into_bytes())
}

/// What a table with the recorded `hash` shows, if it was remembered.
pub(super) fn recall(model: &CanvasModel, hash: &str) -> Option<PageContent> {
    let kept = part(model, &format!("placements/{hash}.json"))?;
    PageContent::recall(kept, hash)
}

fn write(model: &mut CanvasModel, name: &str, bytes: Vec<u8>) -> Result<()> {
    model
        .set_paged_part(format!("{PREFIX}{name}"), bytes)
        .map_err(Error::engine)
}
