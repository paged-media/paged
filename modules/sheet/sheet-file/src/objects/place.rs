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

//! What the `place` command is asked to put on a page: which sheet and which
//! ranges, checked before anything is read or written.

use serde::{Deserialize, Serialize};
use sheet_core::parse_a1;

use super::commands::{loose, named};
use super::{invalid, Answer};
use crate::session::SheetSession;

/// The arguments of `place`.
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Ask {
    /// `range` (the default), `name` or `printArea`.
    pub source: String,
    /// A range, a defined name or table, or a sheet's name (`printArea`).
    #[serde(rename = "ref")]
    pub reference: String,
    /// The first frame of the text chain that takes the cells.
    pub chain: Option<String>,
    pub repeat_header_rows: f64,
    pub sizing: Sizing,
    /// The frame's size in points (`fixed`).
    #[serde(rename = "box")]
    pub size: Option<Size>,
    pub view: Option<View>,
    pub print: Option<Print>,
}

#[derive(Deserialize, Debug, Clone, Copy, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Sizing {
    /// The frame is a window onto the sheet.
    #[default]
    Window,
    /// The frame keeps the size it is given.
    Fixed,
    /// The frame is as large as its cells.
    Fit,
}

#[derive(Deserialize, Debug, Clone, Copy, Default)]
#[serde(default)]
pub struct Size {
    pub width: f64,
    pub height: f64,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct View {
    /// The first cell shown.
    pub top_left: Option<String>,
    /// Keep the view where it is.
    pub lock: bool,
}

#[derive(Deserialize, Debug, Clone, Copy, Default)]
#[serde(default)]
pub struct Print {
    pub headings: bool,
    pub gridlines: bool,
}

/// What is placed.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub sheet: u16,
    /// One frame each, or the parts a chain runs through in turn. A name is
    /// kept as one: the frame follows it.
    pub ranges: Vec<String>,
    /// The first cell the view shows, without `$`.
    pub top_left: Option<String>,
}

/// What `ask` places.
pub fn place(s: &SheetSession, ask: &Ask) -> Answer<Place> {
    if ask.repeat_header_rows < 0.0 {
        return Err(invalid("repeatHeaderRows must be 0 or more"));
    }
    let sized = ask.size.is_some_and(|b| b.width > 0.0 && b.height > 0.0);
    if ask.sizing == Sizing::Fixed && !sized {
        return Err(invalid(
            "sizing fixed needs a box with a width and height above 0",
        ));
    }
    if ask.sizing != Sizing::Fixed && ask.size.is_some() {
        return Err(invalid("a box is given with sizing \"fixed\""));
    }
    let printing = ask.print.is_some_and(|p| p.headings || p.gridlines);
    let view = ask.view.as_ref();
    let top_left = view.and_then(|v| v.top_left.as_deref());
    let viewing = top_left.is_some_and(|t| !t.is_empty()) || view.is_some_and(|v| v.lock);
    if ask.sizing == Sizing::Fit && (printing || viewing) {
        return Err(invalid(
            "sizing \"fit\" places a fixed range; a view and print options need \"window\" or \"fixed\"",
        ));
    }
    if ask.chain.is_some() && (printing || viewing || ask.sizing != Sizing::Window) {
        return Err(invalid(
            "a chain paginates the range; a view, print options and sizing are for one frame",
        ));
    }
    let named_source = ask.source == "name";
    if named_source && (printing || viewing || ask.sizing == Sizing::Fixed) {
        return Err(invalid(
            "a defined name is placed by name; a view, print options and fixed sizing need a range or a print area",
        ));
    }
    let top_left = match top_left {
        None => None,
        Some(given) => {
            let cell = given.replace('$', "").to_ascii_uppercase();
            if parse_a1(&cell).is_none() {
                return Err(invalid(format!("view topLeft \"{given}\" is not a cell")));
            }
            Some(cell)
        }
    };
    let (sheet, ranges) = ranges(s, &ask.source, &ask.reference)?;
    if top_left.is_some() && ranges.len() > 1 {
        return Err(invalid(
            "a print area of several ranges places each from its own top-left; a view topLeft is for one range",
        ));
    }
    Ok(Place {
        sheet,
        ranges,
        top_left,
    })
}

/// The sheet and the ranges `reference` names; a print area of several
/// ranges gives each, in the order it lists them.
fn ranges(s: &SheetSession, source: &str, reference: &str) -> Answer<(u16, Vec<String>)> {
    match source {
        "printArea" => {
            let sheet = named(s, reference)?;
            let areas = s.print_areas(sheet).unwrap_or_default();
            if areas.is_empty() {
                return Err(invalid(format!("sheet \"{reference}\" has no print area")));
            }
            Ok((sheet, areas.into_iter().map(|r| r.range).collect()))
        }
        "name" => {
            if reference.contains(['!', ':']) {
                return Err(invalid(format!("\"{reference}\" is a range, not a name")));
            }
            let first = s.list_sheets().first().map_or(0, |x| x.id);
            let r = s
                .resolve_range_a1(first, reference)
                .map_err(|_| invalid(format!("no defined name or table \"{reference}\"")))?;
            Ok((r.sheet, vec![reference.to_string()]))
        }
        _ => {
            let r = loose(s, reference)?;
            Ok((r.sheet, vec![r.range]))
        }
    }
}
