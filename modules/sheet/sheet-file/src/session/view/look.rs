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

//! Cells in the document's look (sheet ADRs 518 and 524): what a cell's
//! style leaves open is its document styles', and a colour that names a
//! swatch is the one the swatch shows now. The grid of a frame is so what
//! the page prints.

use sheet_grid::{DocumentLook, StyleLook};
use sheet_lower::LoweredStyle;

use crate::page::palette::Facet;

/// Give `styles` the look of the document they are shown in.
pub(super) fn dress(styles: &mut [LoweredStyle], look: &DocumentLook) {
    for style in styles {
        take_styles(style, look);
        take_swatches(style, look);
    }
}

fn take_styles(style: &mut LoweredStyle, look: &DocumentLook) {
    let of = |id: &Option<String>| id.as_ref().and_then(|id| look.styles.get(id));
    let (para, char) = (of(&style.doc_para_style), of(&style.doc_char_style));
    // What both say is the character style's.
    let said = |read: fn(&StyleLook) -> Option<String>| {
        char.and_then(read).or_else(|| para.and_then(read))
    };
    let face = said(|l| l.style.clone()).unwrap_or_default().to_lowercase();
    let says = |words: &[&str]| words.iter().any(|w| face.contains(w));
    style.font_name = style.font_name.take().or(said(|l| l.family.clone()));
    style.font_size_pt = style
        .font_size_pt
        .or(char.and_then(|l| l.size_pt))
        .or(para.and_then(|l| l.size_pt));
    style.bold |= says(&["bold", "black", "heavy"]);
    style.italic |= says(&["italic", "oblique"]);
    if style.text_rgb.is_none() && style.text_swatch.is_none() {
        style.text_rgb = said(|l| l.color.clone());
    }
}

fn take_swatches(style: &mut LoweredStyle, look: &DocumentLook) {
    let shown = |id: &str| look.swatches.get(id).cloned();
    // The swatch that follows a theme slot is there once the cells were
    // placed (engine ADR 1056).
    let fill = match (&style.fill_swatch, &style.fill_theme, &style.fill_rgb) {
        (Some(id), ..) => shown(id),
        (None, Some(theme), Some(_)) => shown(&Facet::CellFill.theme_swatch(theme)),
        _ => None,
    };
    let text = match (&style.text_swatch, &style.text_theme, &style.text_rgb) {
        (Some(id), ..) => shown(id),
        (None, Some(theme), Some(_)) => shown(&Facet::CellText.theme_swatch(theme)),
        _ => None,
    };
    style.fill_rgb = fill.or(style.fill_rgb.take());
    style.text_rgb = text.or(style.text_rgb.take());
    let lines = &mut style.border_lines;
    for line in [
        &mut lines.top,
        &mut lines.right,
        &mut lines.bottom,
        &mut lines.left,
        &mut lines.diagonal_up,
        &mut lines.diagonal_down,
    ]
    .into_iter()
    .flatten()
    {
        let now = line.swatch.as_deref().and_then(shown);
        line.rgb = now.or(line.rgb.take());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn look() -> DocumentLook {
        let style = |family: &str, face: &str, size: f64, color: &str| StyleLook {
            family: Some(family.into()),
            style: Some(face.into()),
            size_pt: Some(size),
            color: Some(color.into()),
        };
        DocumentLook {
            styles: [
                (
                    "para".to_string(),
                    style("Inter", "Semibold", 9.0, "#112233"),
                ),
                (
                    "char".to_string(),
                    StyleLook {
                        style: Some("Italic".into()),
                        ..Default::default()
                    },
                ),
            ]
            .into(),
            swatches: [("Color/Sand".to_string(), "#DDCCAA".to_string())].into(),
        }
    }

    #[test]
    fn a_cell_takes_from_its_document_styles_what_it_leaves_open() {
        let mut styles = [LoweredStyle {
            font_size_pt: Some(14.0),
            doc_para_style: Some("para".into()),
            doc_char_style: Some("char".into()),
            ..LoweredStyle::default_key0()
        }];
        dress(&mut styles, &look());
        let [s] = &styles;
        assert_eq!(s.font_name.as_deref(), Some("Inter"));
        assert_eq!(s.font_size_pt, Some(14.0));
        // The character style's face, not the paragraph style's.
        assert!(s.italic && !s.bold);
        assert_eq!(s.text_rgb.as_deref(), Some("#112233"));
    }

    #[test]
    fn a_colour_that_names_a_swatch_is_the_one_it_shows_now() {
        let mut styles = [
            LoweredStyle {
                fill_swatch: Some("Color/Sand".into()),
                fill_rgb: Some("#000000".into()),
                text_swatch: Some("Color/Gone".into()),
                text_rgb: Some("#445566".into()),
                ..LoweredStyle::default_key0()
            },
            LoweredStyle::default_key0(),
        ];
        dress(&mut styles, &look());
        assert_eq!(styles[0].fill_rgb.as_deref(), Some("#DDCCAA"));
        assert_eq!(styles[0].text_rgb.as_deref(), Some("#445566"));
        assert_eq!(styles[1], LoweredStyle::default_key0());
    }
}
