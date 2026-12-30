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
//! module reads and writes (sheet ADR 519, 534, 535).

use paged_canvas::CanvasModel;
use paged_pixel::fnv1a_32;
use serde::Deserialize;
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

/// The workbook a document keeps.
pub(super) struct Kept {
    pub bytes: Vec<u8>,
    pub name: String,
    pub chart_slots: Vec<u32>,
}

fn part(model: &CanvasModel, name: &str) -> Option<Vec<u8>> {
    model.get_paged_part(&format!("{PREFIX}{name}"))
}

/// What a part written beside the workbook says it belongs to.
fn key(bytes: &[u8]) -> String {
    format!("{}:{:x}", bytes.len(), fnv1a_32(bytes))
}

pub(super) fn read(model: &CanvasModel) -> Option<Kept> {
    #[derive(Deserialize)]
    struct Slots {
        of: String,
        slots: Vec<u32>,
    }
    let bytes = part(model, WORKBOOK)?;
    let name = part(model, NAME).map_or_else(
        || WORKBOOK.to_string(),
        |n| String::from_utf8_lossy(&n).into_owned(),
    );
    let slots = part(model, CHART_SLOTS)
        .and_then(|p| serde_json::from_slice::<Slots>(&p).ok())
        .filter(|s| s.of == key(&bytes));
    Some(Kept {
        chart_slots: slots.map(|s| s.slots).unwrap_or_default(),
        bytes,
        name,
    })
}

/// Keep the workbook `bytes`, the file `name`. The other parts name the bytes
/// they belong to, but for the filter views, which go with the workbook that
/// had them.
pub(super) fn keep(model: &mut CanvasModel, bytes: &[u8], name: &str) -> Result<()> {
    if part(model, WORKBOOK).is_some_and(|held| held != bytes) {
        model
            .delete_paged_part_as(None, &format!("{PREFIX}{FILTER_VIEWS}"))
            .map_err(Error::engine)?;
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

fn write(model: &mut CanvasModel, name: &str, bytes: Vec<u8>) -> Result<()> {
    model
        .set_paged_part(format!("{PREFIX}{name}"), bytes)
        .map_err(Error::engine)
}
