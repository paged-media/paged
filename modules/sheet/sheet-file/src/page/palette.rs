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

//! The document swatches a workbook's colours become (sheet ADR 023, 518).
//!
//! A `frameFillColor` or `cellFillColor` names a swatch, never a colour. The
//! id is content-addressed, `Color/uPagedSheet<Facet><HEX>`, so one colour is
//! ONE swatch however often it is lowered, and the panel that shows the
//! palette names the swatches the placement creates. The facet is part of
//! the id: recolouring the chart palette does not move the data bars.

use std::collections::HashSet;

use dml_native::native::NativeFx;
use dml_native::ops::{self, KnownIds};
use paged_mutate::operation::{SwatchSpec, ThemeRefSpec};
use paged_wire::Mutation;
use sheet_chart::Primitive;
use sheet_format::ThemeRef;
use sheet_lower::{DataBarRect, IconRect, LoweredStyle};

use super::content::PageContent;

/// Which part of the workbook a palette colour came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Facet {
    Chart,
    DataBar,
    CellFill,
    CellText,
    CellStroke,
}

impl Facet {
    fn prefix(self) -> &'static str {
        match self {
            Facet::Chart => "Color/uPagedSheetChart",
            Facet::DataBar => "Color/uPagedSheetDataBar",
            Facet::CellFill => "Color/uPagedSheetCellFill",
            Facet::CellText => "Color/uPagedSheetCellText",
            Facet::CellStroke => "Color/uPagedSheetCellStroke",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Facet::Chart => "paged.sheet chart",
            Facet::DataBar => "paged.sheet data bar",
            Facet::CellFill => "paged.sheet cell fill",
            Facet::CellText => "paged.sheet cell text",
            Facet::CellStroke => "paged.sheet cell border",
        }
    }

    /// The swatch of a canonical hex body.
    pub fn swatch(self, body: &str) -> String {
        format!("{}{body}", self.prefix())
    }

    /// The swatch of `hex`, or none when it is not a colour.
    pub fn swatch_of(self, hex: &str) -> Option<String> {
        ops::hex_body(hex).map(|h| self.swatch(&h))
    }

    /// The swatch that follows theme reference `r` (engine ADR 1056):
    /// addressed by slot and transforms, so every cell with "Accent 1,
    /// Lighter 40%" shares one, and applying a theme recolours it.
    pub fn theme_swatch(self, r: &ThemeRef) -> String {
        let steps: String = r
            .transforms
            .iter()
            .map(|(n, v)| format!("{n}{v}"))
            .collect();
        format!("{}Theme{}{steps}", self.prefix(), r.slot)
    }
}

/// One colour of the palette: a swatch a placement creates.
#[derive(Clone, Debug, PartialEq)]
pub struct PaletteEntry {
    pub self_id: String,
    pub name: String,
    pub facet: Facet,
    /// The canonical hex body, without `#`.
    pub hex: String,
    pub rgb: [u8; 3],
    /// The theme slot the swatch follows; `hex` is the colour it shows now.
    pub theme_ref: Option<ThemeRef>,
}

impl PaletteEntry {
    /// The entry of a canonical hex body.
    pub fn plain(facet: Facet, hex: String) -> Self {
        PaletteEntry {
            self_id: facet.swatch(&hex),
            name: format!("{} {hex}", facet.label()),
            facet,
            rgb: ops::hex_rgb(&hex),
            hex,
            theme_ref: None,
        }
    }

    /// The entry that follows `r`, showing `hex` now.
    pub fn themed(facet: Facet, r: &ThemeRef, hex: String) -> Self {
        let steps: String = r
            .transforms
            .iter()
            .map(|(n, v)| format!(" {n}{v}"))
            .collect();
        PaletteEntry {
            self_id: facet.theme_swatch(r),
            name: format!("{} theme {}{steps}", facet.label(), r.slot),
            facet,
            rgb: ops::hex_rgb(&hex),
            hex,
            theme_ref: Some(r.clone()),
        }
    }

    /// The swatch as `createSwatch` takes it.
    pub fn spec(&self) -> SwatchSpec {
        SwatchSpec {
            self_id: Some(self.self_id.clone()),
            name: Some(self.name.clone()),
            space: "RGB".into(),
            value: self.rgb.iter().map(|&c| c as f32).collect(),
            model: Some("Process".into()),
            alternate_space: None,
            alternate_value: Vec::new(),
            tint: None,
            alpha: None,
            pattern: None,
            theme_ref: self.theme_ref.as_ref().map(|r| ThemeRefSpec {
                slot: r.slot.clone(),
                transforms: r.transforms.clone(),
            }),
        }
    }
}

/// A set of colours in the order they were first met.
#[derive(Default)]
pub struct Colors {
    seen: HashSet<String>,
    entries: Vec<PaletteEntry>,
}

impl Colors {
    pub fn push(&mut self, e: PaletteEntry) {
        if self.seen.insert(e.self_id.clone()) {
            self.entries.push(e);
        }
    }

    /// `hex` in `facet`; a malformed colour is no swatch.
    pub fn add(&mut self, facet: Facet, hex: &str) {
        if let Some(h) = ops::hex_body(hex) {
            self.push(PaletteEntry::plain(facet, h));
        }
    }

    pub fn entries(self) -> Vec<PaletteEntry> {
        self.entries
    }

    /// The `createSwatch` of each the document lacks (see [`KnownIds`]).
    pub fn mint(&self, known: KnownIds) -> Vec<Mutation> {
        ops::swatch_mint_ops(self.entries.iter().map(PaletteEntry::spec), known)
    }
}

/// The colours [`ops::fx_ops`] paints a look with, on an item that has a fill
/// or not.
pub(crate) fn add_fx(colors: &mut Colors, fx: &NativeFx, filled: bool) {
    let mut add = |hex: &str| colors.add(Facet::Chart, hex);
    if filled {
        fx.fill.iter().for_each(|h| add(h));
        fx.gradient
            .iter()
            .flat_map(|g| &g.stops)
            .for_each(|(_, h)| add(h));
    }
    fx.stroke.iter().for_each(|s| add(&s.color));
    fx.drop_shadow.iter().for_each(|s| add(&s.color));
    fx.inner_shadow.iter().for_each(|s| add(&s.color));
    fx.outer_glow.iter().for_each(|s| add(&s.color));
    let stack = fx.effect_stack.iter().filter_map(|e| e.color.as_ref());
    stack.for_each(|h| add(h));
}

/// The chart swatch a `#RRGGBB` colour is painted with.
pub(crate) fn chart_color(hex: &str) -> String {
    Facet::Chart
        .swatch_of(hex)
        .unwrap_or_else(|| Facet::Chart.swatch("000000"))
}

/// The distinct colours of a chart's art. One that names a document swatch
/// is referenced, never minted.
pub fn chart_colors(colors: &mut Colors, prims: &[Primitive]) {
    let add = |colors: &mut Colors, hex: &Option<String>, swatch: &Option<String>| {
        if let (Some(h), None) = (hex, swatch) {
            colors.add(Facet::Chart, h);
        }
    };
    for p in prims {
        match p {
            Primitive::Rect {
                fill,
                stroke,
                fill_swatch_ref,
                stroke_swatch_ref,
                fx,
                ..
            }
            | Primitive::Polygon {
                fill,
                stroke,
                fill_swatch_ref,
                stroke_swatch_ref,
                fx,
                ..
            }
            | Primitive::Wedge {
                fill,
                stroke,
                fill_swatch_ref,
                stroke_swatch_ref,
                fx,
                ..
            } => {
                add(colors, fill, fill_swatch_ref);
                add(colors, stroke, stroke_swatch_ref);
                if let Some(fx) = fx {
                    add_fx(colors, fx, fill.is_some());
                }
            }
            Primitive::Line {
                stroke,
                stroke_swatch_ref,
                fx,
                ..
            } => {
                if stroke_swatch_ref.is_none() {
                    colors.add(Facet::Chart, stroke);
                }
                if let Some(fx) = fx {
                    add_fx(colors, fx, false);
                }
            }
            Primitive::Text {
                color,
                color_swatch_ref,
                ..
            } => add(colors, color, color_swatch_ref),
        }
    }
}

/// The colours of data bars and icons.
pub fn bar_colors(colors: &mut Colors, bars: &[DataBarRect], icons: &[IconRect]) {
    for bar in bars {
        if bar.swatch.is_none() {
            colors.add(Facet::DataBar, &bar.fill);
        }
        if let Some(b) = &bar.border {
            colors.add(Facet::DataBar, b);
        }
        if bar.axis_x.is_some() {
            colors.add(Facet::DataBar, axis_color(bar));
        }
    }
    for shape in icons.iter().flat_map(|i| &i.shapes) {
        colors.add(Facet::DataBar, &shape.fill);
    }
}

/// A bar's axis colour: black unless the rule says otherwise.
pub(crate) fn axis_color(bar: &DataBarRect) -> &str {
    bar.axis_color.as_deref().unwrap_or("#000000")
}

/// The colours one axis of the style table carries: the plain ones first,
/// then those that follow a theme slot.
fn style_colors(
    colors: &mut Colors,
    content: &PageContent,
    facet: Facet,
    pick: impl Fn(&LoweredStyle) -> Paint<'_>,
) {
    let paints = || {
        content
            .overrides()
            .map(&pick)
            .filter(|p| p.swatch.is_none())
            .filter_map(|p| Some((ops::hex_body(p.rgb.as_deref()?)?, p.theme.clone())))
    };
    for (hex, _) in paints().filter(|(_, t)| t.is_none()) {
        colors.push(PaletteEntry::plain(facet, hex));
    }
    for (hex, theme) in paints() {
        if let Some(r) = theme {
            colors.push(PaletteEntry::themed(facet, &r, hex));
        }
    }
}

/// How a style paints one axis: a document swatch as it is (sheet ADR 518),
/// else the swatch that follows its theme slot, else its colour's own.
struct Paint<'a> {
    swatch: &'a Option<String>,
    rgb: &'a Option<String>,
    theme: &'a Option<ThemeRef>,
}

impl Paint<'_> {
    fn id(&self, facet: Facet) -> Option<String> {
        if let Some(s) = self.swatch {
            return Some(s.clone());
        }
        let hex = ops::hex_body(self.rgb.as_deref()?)?;
        Some(match self.theme {
            Some(r) => facet.theme_swatch(r),
            None => facet.swatch(&hex),
        })
    }
}

fn fill_paint(s: &LoweredStyle) -> Paint<'_> {
    Paint {
        swatch: &s.fill_swatch,
        rgb: &s.fill_rgb,
        theme: &s.fill_theme,
    }
}

fn text_paint(s: &LoweredStyle) -> Paint<'_> {
    Paint {
        swatch: &s.text_swatch,
        rgb: &s.text_rgb,
        theme: &s.text_theme,
    }
}

/// The swatch a cell fill is painted with, or none.
pub fn cell_fill_ref(s: &LoweredStyle) -> Option<String> {
    fill_paint(s).id(Facet::CellFill)
}

/// The swatch a cell's text is painted with, or none.
pub fn cell_text_ref(s: &LoweredStyle) -> Option<String> {
    text_paint(s).id(Facet::CellText)
}

/// The colours a table's cells are painted with: fills, then borders.
pub fn cell_colors(content: &PageContent) -> Colors {
    let mut colors = Colors::default();
    cell_fill_colors(&mut colors, content);
    for s in content.overrides() {
        let l = &s.border_lines;
        for line in [&l.top, &l.right, &l.bottom, &l.left].into_iter().flatten() {
            if let (Some(rgb), None) = (&line.rgb, &line.swatch) {
                colors.add(Facet::CellStroke, rgb);
            }
        }
        // An automatic diagonal is drawn as a page line in black (a table
        // edge takes the table's default).
        for line in [&l.diagonal_up, &l.diagonal_down].into_iter().flatten() {
            if line.swatch.is_none() {
                colors.add(Facet::CellStroke, line.rgb.as_deref().unwrap_or("#000000"));
            }
        }
    }
    colors
}

fn cell_fill_colors(colors: &mut Colors, content: &PageContent) {
    style_colors(colors, content, Facet::CellFill, fill_paint);
}

/// The colours of a table's cell text.
pub fn text_colors(content: &PageContent) -> Colors {
    let mut colors = Colors::default();
    style_colors(&mut colors, content, Facet::CellText, text_paint);
    colors
}

/// THE WORKBOOK PALETTE: every colour a placement mints, once each, charts
/// first, then per region its data bars, fills and borders.
pub fn workbook_palette(charts: &[Vec<Primitive>], regions: &[PageContent]) -> Vec<PaletteEntry> {
    let mut colors = Colors::default();
    for prims in charts {
        chart_colors(&mut colors, prims);
    }
    for region in regions {
        bar_colors(&mut colors, &region.cells.databars, &region.cells.icons);
        for e in cell_colors(region).entries() {
            colors.push(e);
        }
    }
    colors.entries()
}
