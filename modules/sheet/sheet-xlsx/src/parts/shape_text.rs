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

//! The text of a drawing shape (`xdr:txBody`): its paragraphs and runs as
//! authored, and where it stands in the shape.

use paged_ooxml::drawingml::{color_in, Color};
use paged_ooxml::tree::{El, Ns};
use paged_ooxml::units::EMU_PER_PT;

/// The insets DrawingML has when a body names none (left, top, right,
/// bottom; points).
const INSETS: [f64; 4] = [7.2, 3.6, 7.2, 3.6];

#[derive(Clone, Debug, PartialEq, Default)]
pub struct ShapeRun {
    pub text: String,
    /// Points.
    pub size: Option<f64>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    /// A face by name; a theme's own (`+mn-lt`) is none.
    pub font: Option<String>,
    pub color: Option<Color>,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct ShapeParagraph {
    /// `l`, `ctr`, `r`, `just`, …
    pub align: Option<String>,
    pub runs: Vec<ShapeRun>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShapeText {
    /// Left, top, right, bottom, in points.
    pub insets: [f64; 4],
    /// `t`, `ctr` or `b`.
    pub anchor: Option<String>,
    pub wrap: bool,
    /// `horz`, `vert`, `vert270`, …
    pub direction: Option<String>,
    /// The colour the shape's style gives its text.
    pub color: Option<Color>,
    pub paragraphs: Vec<ShapeParagraph>,
}

impl ShapeText {
    pub fn is_empty(&self) -> bool {
        self.paragraphs
            .iter()
            .flat_map(|p| &p.runs)
            .all(|r| r.text.is_empty())
    }
}

/// The text in `body`, with the font reference of the shape's `style`.
pub(super) fn read(body: Option<&El>, style: Option<&El>) -> Option<ShapeText> {
    let body = body?;
    let props = body.child(Ns::A, "bodyPr");
    let attr = |name: &str| props.and_then(|p| p.attr(name));
    let mut insets = INSETS;
    for (inset, name) in insets.iter_mut().zip(["lIns", "tIns", "rIns", "bIns"]) {
        if let Some(emu) = props.and_then(|p| p.attr_i64(name)) {
            *inset = emu as f64 / EMU_PER_PT;
        }
    }
    Some(ShapeText {
        insets,
        anchor: attr("anchor").map(str::to_string),
        wrap: attr("wrap") != Some("none"),
        direction: attr("vert").map(str::to_string),
        color: style
            .and_then(|s| s.child(Ns::A, "fontRef"))
            .and_then(color_in),
        paragraphs: body.children_named(Ns::A, "p").map(paragraph).collect(),
    })
}

fn paragraph(p: &El) -> ShapeParagraph {
    let runs = p.children.iter().filter_map(|r| match r.local.as_str() {
        "r" | "fld" => {
            let text = r.child(Ns::A, "t").map(El::deep_text)?;
            Some(run(r.child(Ns::A, "rPr"), text))
        }
        "br" => Some(run(r.child(Ns::A, "rPr"), "\n".to_string())),
        _ => None,
    });
    let mut runs: Vec<ShapeRun> = runs.collect();
    if runs.is_empty() {
        // An empty paragraph is as high as its mark.
        runs.push(run(p.child(Ns::A, "endParaRPr"), String::new()));
    }
    ShapeParagraph {
        align: p
            .child(Ns::A, "pPr")
            .and_then(|p| p.attr("algn"))
            .map(str::to_string),
        runs,
    }
}

fn run(props: Option<&El>, text: String) -> ShapeRun {
    let flag = |name: &str| props.and_then(|p| p.attr_bool(name)).unwrap_or(false);
    let named =
        |name: &str, none: &str| props.and_then(|p| p.attr(name)).is_some_and(|v| v != none);
    ShapeRun {
        text,
        size: props
            .and_then(|p| p.attr_i64("sz"))
            .map(|sz| sz as f64 / 100.0),
        bold: flag("b"),
        italic: flag("i"),
        underline: named("u", "none"),
        strike: named("strike", "noStrike"),
        font: props
            .and_then(|p| p.child(Ns::A, "latin"))
            .and_then(|f| f.attr("typeface"))
            .filter(|f| !f.is_empty() && !f.starts_with('+'))
            .map(str::to_string),
        color: props
            .and_then(|p| p.child(Ns::A, "solidFill"))
            .and_then(color_in),
    }
}
