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

//! The length units of a document, as points. A document's pixel is a point;
//! only a data expression's `px` is CSS's 1/96 inch (modules/data ADR 558).

/// Points in a millimetre.
pub const PT_PER_MM: f64 = 72.0 / 25.4;

/// The units a script, a command line and a field read and write lengths in,
/// as points per unit; `px` is a point per pixel at 72 dpi.
pub const UNITS: &[(&str, f64)] = &[
    ("pt", 1.0),
    ("mm", PT_PER_MM),
    ("cm", 72.0 / 2.54),
    ("in", 72.0),
    ("pc", 12.0),
    ("px", 1.0),
    // A cicero as InDesign measures it (twelve Didot points).
    ("ci", 12.787_875),
    // An agate: fourteen to the inch.
    ("ag", 72.0 / 14.0),
];

/// Points in one `unit` of [`UNITS`].
pub fn points_per(unit: &str) -> Option<f64> {
    let row = UNITS.iter().find(|(name, _)| *name == unit)?;
    Some(row.1)
}
