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

//! The papers a sheet is printed on, by the numbers a workbook has for them
//! (ECMA-376 §18.3.1.63, `paperSize`; 12 and 13 are the Japanese sizes, as
//! Excel prints them).

use sheet_xlsx::parts::page_setup::PageSetup;

/// The paper of a sheet that names none.
const LETTER: u32 = 1;

pub(super) const PT_PER_MM: f64 = 72.0 / 25.4;

/// Number, name, and the short and the long side in millimetres.
#[rustfmt::skip]
const PAPERS: &[(u32, &str, f64, f64)] = &[
    (1, "Letter", 215.9, 279.4),
    (3, "Tabloid", 279.4, 431.8),
    (5, "Legal", 215.9, 355.6),
    (6, "Statement", 139.7, 215.9),
    (7, "Executive", 184.15, 266.7),
    (8, "A3", 297.0, 420.0),
    (9, "A4", 210.0, 297.0),
    (11, "A5", 148.0, 210.0),
    (70, "A6", 105.0, 148.0),
    (66, "A2", 420.0, 594.0),
    (12, "B4 (JIS)", 257.0, 364.0),
    (13, "B5 (JIS)", 182.0, 257.0),
    (42, "B4 (ISO)", 250.0, 353.0),
    (34, "B5 (ISO)", 176.0, 250.0),
    (14, "Folio", 215.9, 330.2),
    (20, "Envelope #10", 104.775, 241.3),
    (27, "Envelope DL", 110.0, 220.0),
    (28, "Envelope C5", 162.0, 229.0),
    (30, "Envelope C4", 229.0, 324.0),
    (31, "Envelope C6", 114.0, 162.0),
    (37, "Envelope Monarch", 98.425, 190.5),
];

/// Further numbers a file may have, without a name to choose them by.
#[rustfmt::skip]
const OTHERS: &[(u32, f64, f64)] = &[
    (2, 215.9, 279.4),
    (4, 431.8, 279.4),
    (10, 210.0, 297.0),
    (15, 215.0, 275.0),
    (16, 254.0, 355.6),
    (17, 279.4, 431.8),
    (18, 215.9, 279.4),
    (19, 98.425, 225.425),
    (21, 114.3, 263.525),
    (22, 120.65, 279.4),
    (23, 127.0, 292.1),
    (24, 431.8, 558.8),
    (25, 558.8, 863.6),
    (26, 863.6, 1117.6),
    (29, 324.0, 458.0),
    (32, 114.0, 229.0),
    (33, 250.0, 353.0),
    (35, 176.0, 125.0),
    (36, 110.0, 230.0),
    (38, 92.075, 165.1),
    (39, 377.825, 279.4),
    (40, 215.9, 304.8),
    (41, 215.9, 330.2),
    (43, 100.0, 148.0),
    (44, 228.6, 279.4),
    (45, 254.0, 279.4),
    (46, 381.0, 279.4),
    (47, 220.0, 220.0),
    (50, 235.585, 304.8),
    (51, 235.585, 381.0),
    (52, 296.926, 457.2),
    (53, 236.0, 322.0),
    (54, 215.9, 279.4),
    (55, 210.0, 297.0),
    (56, 235.585, 304.8),
    (57, 227.0, 356.0),
    (58, 305.0, 487.0),
    (59, 215.9, 322.326),
    (60, 210.0, 330.0),
    (61, 148.0, 210.0),
    (62, 182.0, 257.0),
    (63, 322.0, 445.0),
    (64, 174.0, 235.0),
    (65, 201.0, 276.0),
    (67, 297.0, 420.0),
    (68, 322.0, 445.0),
];

/// A paper a host can offer, upright, in points.
#[derive(serde::Serialize, Debug, Clone, PartialEq)]
pub struct PaperSize {
    pub id: u32,
    pub name: &'static str,
    pub width: f64,
    pub height: f64,
}

/// The papers with a name.
pub fn papers() -> Vec<PaperSize> {
    let all = PAPERS.iter();
    all.map(|(id, name, w, h)| PaperSize {
        id: *id,
        name,
        width: points(*w),
        height: points(*h),
    })
    .collect()
}

/// A length in points, without the last digits of the conversion.
fn points(mm: f64) -> f64 {
    (mm * PT_PER_MM * 1e4).round() / 1e4
}

fn millimetres(id: u32) -> Option<(f64, f64)> {
    let named = PAPERS.iter().find(|p| p.0 == id).map(|p| (p.2, p.3));
    named.or_else(|| OTHERS.iter().find(|p| p.0 == id).map(|p| (p.1, p.2)))
}

pub(super) fn name(id: u32) -> Option<&'static str> {
    PAPERS.iter().find(|p| p.0 == id).map(|p| p.1)
}

/// The number of the paper called `name`.
pub(super) fn named(name: &str) -> Option<u32> {
    let own = |p: &&(u32, &str, f64, f64)| p.1.eq_ignore_ascii_case(name.trim());
    PAPERS.iter().find(own).map(|p| p.0)
}

/// The number of the paper of a size in millimetres, half a millimetre off at
/// most.
pub(super) fn sized((w, h): (f64, f64)) -> Option<u32> {
    let near = |a: f64, b: f64| (a - b).abs() <= 0.5;
    let own = |p: &&(u32, &str, f64, f64)| near(p.2, w) && near(p.3, h);
    PAPERS.iter().find(own).map(|p| p.0)
}

/// The number of the paper a sheet is printed on.
pub(super) fn number(setup: &PageSetup) -> Option<u32> {
    match (setup.paper, setup.paper_mm) {
        (Some(id), _) if millimetres(id).is_some() => Some(id),
        (None, Some(_)) => None,
        _ => Some(LETTER),
    }
}

/// The paper of a sheet, upright, in points.
pub(super) fn upright(setup: &PageSetup) -> (f64, f64) {
    let own = setup.paper_mm.filter(|_| setup.paper.is_none());
    let (w, h) = own
        .or_else(|| millimetres(number(setup)?))
        .unwrap_or((215.9, 279.4));
    (points(w), points(h))
}

/// The paper as the sheet is printed on it.
pub(in crate::session::view) fn turned(setup: &PageSetup) -> (f64, f64) {
    let (w, h) = upright(setup);
    match setup.landscape {
        true => (h, w),
        false => (w, h),
    }
}
