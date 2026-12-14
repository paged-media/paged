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

//! PM-0023 D9 — a binding's content as a data engine lowered it, written on
//! the document's model by the engine's own writer for its kind, with no
//! host: how a plug-in writes what its data engine resolved
//! (`doc.dataApply({ lowered })`). `paged data apply` reaches the same
//! writers from the recipe. The kinds move here one by one; a kind not yet
//! here is refused by name.

use data_lower::{LoweredBarcode, LoweredTable};
use paged_canvas::CanvasModel;
use serde_json::{Map, Value};

/// Write `lowered` (`{ kind, binding, … }`): the writer's report, or an error
/// and nothing written.
///
/// - `barcode`: `{ binding, barcode, frame?, page?, stamp? }`, the symbol
///   [`crate::barcode::barcode`] draws into frame `frame` (its `Self`), or
///   with no frame at the start of `page`; `stamp` holds the caller's keys
///   for the modules' labels.
/// - `image`: `{ binding, frame, uri, fit? }`, the picture at `uri` (a link
///   the host's resolver serves) [`crate::image::image`] places in the
///   graphic frame `frame` with the IDML fit `fit`.
/// - `table`: `{ binding, table, frame?, tableId?, page?, stamp? }`, the
///   table [`crate::table::table`] places in text frame `frame`, else in the
///   frame an earlier run labelled, else in a fresh frame on `page`;
///   `tableId` names the table an earlier run placed there.
pub fn write_lowered(model: &mut CanvasModel, lowered: &Value) -> Result<Value, String> {
    let text = |k: &str| lowered[k].as_str().filter(|s| !s.is_empty());
    let binding = text("binding").ok_or("name the binding the content is lowered for")?;
    match lowered["kind"].as_str() {
        Some("barcode") => {
            let symbol: LoweredBarcode = serde_json::from_value(lowered["barcode"].clone())
                .map_err(|e| format!("the lowered barcode: {e}"))?;
            let stamp: Map<String, Value> =
                lowered["stamp"].as_object().cloned().unwrap_or_default();
            crate::barcode::barcode(
                model,
                binding,
                text("frame"),
                text("page"),
                &symbol,
                &stamp,
                false,
            )
        }
        Some("image") => crate::image::image(
            model,
            binding,
            text("frame").ok_or("name the graphic frame the picture goes in")?,
            crate::image::Picture::Link(text("uri").ok_or("name the picture's uri")?),
            text("fit"),
            false,
        ),
        Some("table") => {
            let table: LoweredTable = serde_json::from_value(lowered["table"].clone())
                .map_err(|e| format!("the lowered table: {e}"))?;
            let stamp: Map<String, Value> =
                lowered["stamp"].as_object().cloned().unwrap_or_default();
            crate::table::table(
                model,
                binding,
                &table,
                crate::table::TableAt {
                    frame: text("frame"),
                    table_id: text("tableId"),
                    page: text("page"),
                },
                &stamp,
                false,
            )
        }
        Some(other) => Err(format!(
            "a lowered {other} is written by the module's writer yet, not by the engine"
        )),
        None => Err("name the lowered content's kind".into()),
    }
}
