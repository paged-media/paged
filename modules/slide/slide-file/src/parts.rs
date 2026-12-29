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

//! What a deck document keeps beside its slides: container parts under the
//! module's namespace.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// The module's part namespace.
pub const PREFIX: &str = "paged/media.paged.slide/";
/// The deck the document was opened from, byte for byte.
pub const SOURCE: &str = "paged/media.paged.slide/source/original.pptx";
/// The import report ([`crate::Report`]) as JSON.
pub const REPORT: &str = "paged/media.paged.slide/import/report.json";
/// The charts' workbooks by chart part ([`Charts`]) as JSON.
pub const CHARTS: &str = "paged/media.paged.slide/charts/charts.json";

/// The index of the charts' workbooks (slide ADR 715).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Charts {
    pub v: u32,
    /// By chart part (`ppt/charts/chart1.xml`).
    pub charts: BTreeMap<String, Chart>,
}

/// One chart's workbook.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chart {
    /// Its part, below [`PREFIX`] (`charts/chart1.xlsx`).
    pub workbook: String,
    pub origin: slide_sheet::Origin,
    /// The document changed the workbook (export writes the chart).
    #[serde(default)]
    pub edited: bool,
}

/// A chart part's workbook part below [`PREFIX`]:
/// `ppt/charts/chart3.xml` is `charts/chart3.xlsx`.
pub fn workbook(chart_part: &str) -> String {
    let file = chart_part.rsplit('/').next().unwrap_or(chart_part);
    let lower = file.to_ascii_lowercase();
    let stem = lower
        .strip_suffix(".xml")
        .map_or(file, |stem| &file[..stem.len()]);
    format!("charts/{stem}.xlsx")
}

/// The module's parts of the container `paged`, by full path; empty when it
/// does not read.
pub fn of(paged: &[u8]) -> BTreeMap<String, Vec<u8>> {
    use paged_ooxml::opc::{read_zip, ZipEntry};
    /// The most a document unpacks to: the bound the engine reads with.
    const MAX_BYTES: u64 = 2 << 30;
    read_zip(paged, MAX_BYTES)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|entry| match entry {
            ZipEntry::File { name, bytes } if name.starts_with(PREFIX) => Some((name, bytes)),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chart_names_its_workbook() {
        assert_eq!(workbook("ppt/charts/chart3.xml"), "charts/chart3.xlsx");
        assert_eq!(workbook("ppt/charts/chart3.XML"), "charts/chart3.xlsx");
        assert_eq!(workbook("chart"), "charts/chart.xlsx");
    }
}
