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

//! The workbook's stored versions (sheet ADR 539).
//!
//! A write saves the workbook under a name made of what it holds (its parts,
//! not how they are packed: a browser's deflate packs otherwise than a native
//! one, engine ADR 1542), and the document's label says which one is current: that is how a document's undo
//! takes a change of the workbook back. Every host keeps them in the same two
//! container parts, `versions/<hash>.xlsx` and `versions/<hash>.json`.

use paged_ooxml::{read_zip_each, ZipEntry, ZipReadError, MAX_UNCOMPRESSED_BYTES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{failed, Answer};
use crate::page::json::js_json;
use crate::session::{ChartPatch, SheetSession};

/// A saved version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    /// The same workbook has the same one, whichever host saved it.
    pub hash: String,
    pub xlsx: Vec<u8>,
    /// What its workbook file does not hold, as JSON text.
    pub meta: String,
}

/// Save the workbook, the file `name`, as a version.
pub fn save(s: &mut SheetSession, name: &str) -> Answer<Version> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Meta<'a> {
        v: u32,
        name: &'a str,
        /// Written before the file held its charts; always empty now.
        chart_ops: [(); 0],
        charts_in_xlsx: bool,
        /// The charts deleted: the others keep the numbers the pages name
        /// them by.
        #[serde(skip_serializing_if = "Vec::is_empty")]
        chart_slots: Vec<u32>,
        /// Which of the document's workbooks it is of.
        #[serde(skip_serializing_if = "Option::is_none")]
        workbook: Option<u32>,
    }
    let xlsx = s.save_xlsx()?;
    let meta = js_json(&Meta {
        v: 1,
        name,
        chart_ops: [],
        charts_in_xlsx: true,
        chart_slots: s.chart_tombstones(),
        workbook: s.workbook(),
    });
    let mut held = Sha256::new();
    read_zip_each(&xlsx, MAX_UNCOMPRESSED_BYTES, |entry| {
        if let ZipEntry::File { name, bytes } = entry {
            for part in [name.as_bytes(), &bytes] {
                held.update((part.len() as u64).to_le_bytes());
                held.update(part);
            }
        }
        Ok::<(), ZipReadError>(())
    })
    .map_err(|e| failed(e.to_string()))?;
    held.update(&meta);
    let digest = held.finalize();
    let hash = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
    Ok(Version { hash, xlsx, meta })
}

/// What a version's meta gave the workbook.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub name: String,
    /// Charts were deleted from it.
    pub deleted_charts: bool,
    /// What could not be done again.
    pub refused: Vec<String>,
}

/// Bring a workbook just read from a version's file to what the version was.
pub fn restore(s: &mut SheetSession, meta: &str) -> Answer<Restored> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Meta {
        name: String,
        #[serde(default)]
        chart_ops: Vec<ChartOp>,
        #[serde(default)]
        charts_in_xlsx: bool,
        #[serde(default)]
        chart_slots: Vec<u32>,
        #[serde(default)]
        workbook: Option<u32>,
    }
    let meta: Meta =
        serde_json::from_str(meta).map_err(|e| failed(format!("the version's record: {e}")))?;
    s.set_workbook(meta.workbook);
    s.restore_chart_slots(&meta.chart_slots)?;
    let mut refused = Vec::new();
    // A version saved before the engine wrote charts has the work on them
    // beside its file.
    let ops = meta.chart_ops.into_iter().filter(|_| !meta.charts_in_xlsx);
    for op in ops {
        let done = match op {
            ChartOp::Add {
                sheet,
                values,
                categories,
                kind,
                title,
            } => s
                .add_chart(sheet, &values, &categories, &kind, &title, "")
                .map(|_| ()),
            ChartOp::Update { index, patch } => s.update_chart(index, *patch),
            // The file has it deleted already.
            ChartOp::Delete { index } if meta.chart_slots.contains(&index) => Ok(()),
            ChartOp::Delete { index } => s.delete_chart(index),
        };
        refused.extend(done.err().map(|e| e.to_string()));
    }
    Ok(Restored {
        name: meta.name,
        deleted_charts: !meta.chart_slots.is_empty(),
        refused,
    })
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum ChartOp {
    Add {
        sheet: u16,
        values: String,
        #[serde(default)]
        categories: String,
        kind: String,
        #[serde(default)]
        title: String,
    },
    Update {
        index: u32,
        patch: Box<ChartPatch>,
    },
    Delete {
        index: u32,
    },
}
