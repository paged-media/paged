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

//! The one writer of a data set's apply (spec §9.9, "switch between data
//! sets"; PM-0023 D9): the editor hands it the rows its data engine made
//! (`apply_data_set`: one per variable, the captured value or why it cannot
//! be written) with where each lands in the document, which only the
//! editor's session knows (`doc.dataApply` with `lowered: { kind: "dataSet"
//! }`).
//!
//! Every row goes in ONE batch, one undo step however many variables the
//! set moves: a text value as a `Set` of its text variable's contents, or a
//! `setFieldValue` at its placeholder field (back to front per story, so
//! that no write moves an offset a later one uses); a picture placed in its
//! frame, as the image writer places it; a visibility as the element's
//! `elementVisible`; a property as the property writer writes it, a literal
//! colour's swatch minted in the batch. A row with nowhere to land, or that
//! the document refuses, is reported with why and the rest written.

use data_lower::LoweredProperty;
use paged_canvas::CanvasModel;
use serde_json::json;

use crate::image::Picture;
use crate::property::{Alongside, PropertyReport, PropertyWrite};
use crate::variable::ValueWrite;

/// Where a text variable's value lands: its text variable (`variable`, its
/// `Self`), or the placeholder field at `offset` in `story`.
#[derive(Debug, Clone, Copy)]
pub struct FieldAt<'a> {
    pub story: &'a str,
    pub offset: u32,
    pub variable: Option<&'a str>,
}

/// One variable of the set, as the data engine captured it, with where it
/// lands (`None` when the document holds no target for it).
pub enum Row<'a> {
    Text {
        variable: &'a str,
        text: Option<&'a str>,
        field: Option<FieldAt<'a>>,
    },
    Image {
        variable: &'a str,
        href: Option<&'a str>,
        frame: Option<&'a str>,
    },
    Visibility {
        variable: &'a str,
        visible: Option<bool>,
        /// The element's address (`rectangle:u12`), or a frame's `Self`.
        element: Option<&'a str>,
    },
    Property {
        variable: &'a str,
        property: &'a LoweredProperty,
        host: Option<&'a str>,
    },
    /// A row the data engine says cannot be written, and why.
    Skipped {
        variable: &'a str,
        kind: &'a str,
        reason: String,
    },
}

/// Apply the set's rows as one batch, one undo step; pictures fitted with
/// `fit` (an IDML fitting, `Proportionally` when none is named).
pub fn write(model: &mut CanvasModel, rows: &[Row<'_>], fit: Option<&str>) -> PropertyReport {
    let fit = fit.filter(|f| !f.is_empty()).unwrap_or("Proportionally");
    let mut writes = Vec::new();
    let mut alongside = Vec::new();
    // Placeholder writes back to front per story; stories in first-seen order.
    let mut texts: Vec<(&str, Option<&str>, FieldAt<'_>)> = Vec::new();
    for row in rows {
        match row {
            Row::Property {
                variable,
                property,
                host,
            } => writes.push(PropertyWrite {
                binding: variable,
                property,
                host: *host,
            }),
            Row::Text {
                variable,
                text,
                field: Some(field),
            } => texts.push((variable, *text, *field)),
            Row::Text {
                variable,
                field: None,
                ..
            } => alongside.push(kept(
                variable,
                "textVariableContents",
                "no placeholder field for this variable is present in the document \
                 (place the variable once, then data sets drive it)",
            )),
            Row::Image {
                variable,
                href,
                frame,
            } => alongside.push(image(model, variable, *href, *frame, fit)),
            Row::Visibility {
                variable,
                visible,
                element,
            } => alongside.push(visibility(model, variable, *visible, *element)),
            Row::Skipped {
                variable,
                kind,
                reason,
            } => alongside.push(kept(variable, kind, reason)),
        }
    }
    let mut stories: Vec<&str> = Vec::new();
    for (_, _, f) in &texts {
        if !stories.contains(&f.story) {
            stories.push(f.story);
        }
    }
    texts.sort_by_key(|(_, _, f)| {
        let at = stories.iter().position(|s| *s == f.story).unwrap_or(0);
        (at, std::cmp::Reverse(f.offset))
    });
    for (variable, text, f) in texts {
        let w = ValueWrite {
            key: variable,
            value: text,
            story: f.story,
            offset: f.offset,
            variable: f.variable,
        };
        let (path, target) = match f.variable {
            Some(id) => ("textVariableContents", format!("textVariable:{id}")),
            None => ("fieldValue", format!("field:{}@{}", f.story, f.offset)),
        };
        alongside.push(Alongside {
            binding: variable.to_string(),
            path: path.to_string(),
            value: Some(json!(text)),
            targets: vec![target],
            ops: crate::variable::value_op(&w).map(|m| vec![m]),
        });
    }
    crate::property::write_with(model, &writes, alongside)
}

fn kept(variable: &str, path: &str, why: &str) -> Alongside {
    Alongside {
        binding: variable.to_string(),
        path: path.to_string(),
        value: None,
        targets: Vec::new(),
        ops: Err(why.to_string()),
    }
}

fn image(
    model: &CanvasModel,
    variable: &str,
    href: Option<&str>,
    frame: Option<&str>,
    fit: &str,
) -> Alongside {
    let Some(frame) = frame else {
        return kept(
            variable,
            "picture",
            "no bound rectangle for this image variable",
        );
    };
    let Some(href) = href.filter(|h| !h.is_empty()) else {
        return kept(
            variable,
            "picture",
            "the captured reference is not URI-addressable",
        );
    };
    match crate::image::plan(model, frame, Picture::Link(href), Some(fit)) {
        Ok(planned) => Alongside {
            binding: variable.to_string(),
            path: "picture".into(),
            value: Some(json!({ "link": href, "fit": fit })),
            targets: vec![planned.address],
            ops: Ok(planned.ops),
        },
        Err(why) => kept(variable, "picture", &why),
    }
}

fn visibility(
    model: &CanvasModel,
    variable: &str,
    visible: Option<bool>,
    element: Option<&str>,
) -> Alongside {
    let Some(element) = element else {
        return kept(
            variable,
            "elementVisible",
            "no bound element for this visibility variable",
        );
    };
    let Some(visible) = visible else {
        return kept(variable, "elementVisible", "no captured visibility value");
    };
    let named = if element.contains(':') {
        element.to_string()
    } else {
        format!("frame:{element}")
    };
    let Some(address) = model.resolve_address(&named) else {
        return kept(
            variable,
            "elementVisible",
            &format!("no element {element} in the document"),
        );
    };
    let planned = crate::set_plan::set(model, &address, "elementVisible", json!(visible))
        .map_err(|e| format!("{address}: {e}"));
    Alongside {
        binding: variable.to_string(),
        path: "elementVisible".into(),
        value: Some(json!(visible)),
        targets: vec![address.to_string()],
        ops: planned.map(|m| vec![m]),
    }
}
