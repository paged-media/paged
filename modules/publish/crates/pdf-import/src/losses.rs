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

//! What the reader could not carry exactly, by code: how it fared and what
//! to say of it. The bundle words the same codes in the person's language.

use paged_loss::{LossEntry, LossSeverity};

const WORDS: &[(&str, LossSeverity, &str)] = &[
    (
        "shading.function_sampled",
        LossSeverity::Approximated,
        "a function shading became a picture",
    ),
    (
        "shading.mesh_sampled",
        LossSeverity::Approximated,
        "a mesh shading became a picture",
    ),
    (
        "shading.mesh_too_large",
        LossSeverity::Approximated,
        "a mesh shading with too many patches became a picture",
    ),
    (
        "shading.mesh_function",
        LossSeverity::Approximated,
        "a mesh shading maps its colors through a curve; the native mesh blends the corner colors",
    ),
    (
        "shading.mesh_background",
        LossSeverity::Dropped,
        "the background color of a mesh shading is not painted",
    ),
    (
        "shading.mesh_patches",
        LossSeverity::Info,
        "a mesh is separate patches, not one grid",
    ),
    (
        "shading.focal_sampled",
        LossSeverity::Approximated,
        "a radial gradient with a moved center became a picture",
    ),
    (
        "shading.skewed_sampled",
        LossSeverity::Approximated,
        "a skewed radial gradient became a picture",
    ),
    (
        "shading.degenerate",
        LossSeverity::Approximated,
        "a gradient without a length became a picture",
    ),
    (
        "shading.no_extend",
        LossSeverity::Approximated,
        "a gradient that stops at its ends continues its end colors",
    ),
    (
        "pattern.tiling_expanded",
        LossSeverity::Info,
        "a pattern fill became copies of its tile",
    ),
    (
        "pattern.tiling_flattened",
        LossSeverity::Approximated,
        "a pattern fill with too many tiles has the tile's color",
    ),
    (
        "pattern.too_deep",
        LossSeverity::Dropped,
        "a pattern inside a pattern is left out",
    ),
    (
        "stroke.nonuniform",
        LossSeverity::Approximated,
        "a stroke drawn under an uneven scale has its average width",
    ),
    (
        "stroke.pattern",
        LossSeverity::Approximated,
        "a patterned stroke has one color",
    ),
    (
        "stroke.gradient",
        LossSeverity::Approximated,
        "a gradient stroke has the gradient's first color",
    ),
    (
        "stroke.hairline",
        LossSeverity::Info,
        "a hairline is 0.25 pt wide",
    ),
    (
        "stroke.dash_phase",
        LossSeverity::Approximated,
        "a dash pattern starts at its beginning, not at the PDF's offset",
    ),
    (
        "gradient.nonuniform",
        LossSeverity::Approximated,
        "a gradient is placed under an uneven scale",
    ),
    (
        "text.unreadable_font",
        LossSeverity::Dropped,
        "text in a font that cannot be read is left out",
    ),
    (
        "text.invisible",
        LossSeverity::Dropped,
        "invisible text (a scan's text layer) is left out",
    ),
    (
        "text.stroked",
        LossSeverity::Approximated,
        "outlined text keeps only its fill",
    ),
    (
        "text.type3_as_paths",
        LossSeverity::Approximated,
        "text in a font the PDF draws itself (Type 3) is paths",
    ),
    (
        "text.pattern_fill",
        LossSeverity::Approximated,
        "text filled with a pattern is black",
    ),
    (
        "text.unmatched_outlined",
        LossSeverity::Approximated,
        "text that could not be set as text is outlines",
    ),
    (
        "text.rotated_outlined",
        LossSeverity::Approximated,
        "turned text is outlines",
    ),
    (
        "text.missing_font_outlined",
        LossSeverity::Approximated,
        "text in a font the document lacks is outlines",
    ),
    (
        "text.missing_font",
        LossSeverity::Approximated,
        "text is set in a font the document lacks",
    ),
    (
        "text.nonuniform_scale",
        LossSeverity::Approximated,
        "text placed under an uneven scale is scaled evenly",
    ),
    (
        "mask.too_deep",
        LossSeverity::Dropped,
        "a soft mask inside a soft mask is left out",
    ),
    (
        "mask.backdrop",
        LossSeverity::Dropped,
        "the backdrop color of a soft mask is not carried",
    ),
    (
        "mask.transfer",
        LossSeverity::Dropped,
        "the transfer function of a soft mask is not carried",
    ),
    (
        "mask.complex_dropped",
        LossSeverity::Dropped,
        "a soft mask of several objects is left out; the artwork shows unmasked",
    ),
    (
        "mask.text_target",
        LossSeverity::Dropped,
        "masked text shows unmasked",
    ),
    (
        "mask.per_item",
        LossSeverity::Approximated,
        "a soft mask over several objects masks each on its own",
    ),
    (
        "mask.nested_dropped",
        LossSeverity::Dropped,
        "a mask under another mask is left out",
    ),
    (
        "image.stencil_pattern",
        LossSeverity::Approximated,
        "an image mask painted with a pattern is gray",
    ),
    (
        "image.undecodable",
        LossSeverity::Dropped,
        "a picture that cannot be decoded is left out",
    ),
    (
        "page.unreadable",
        LossSeverity::Dropped,
        "a page that cannot be read is empty",
    ),
    (
        "page.limit",
        LossSeverity::Dropped,
        "a page past the limit asked for is left out",
    ),
    (
        "comment.region",
        LossSeverity::Approximated,
        "a comment on marked text stands at the text's top left",
    ),
    (
        "comment.page_left_out",
        LossSeverity::Dropped,
        "a comment on a page that was not read is left out",
    ),
];

/// `count` occurrences of `code`, worded.
pub(crate) fn entry(code: &str, count: usize) -> LossEntry {
    let (severity, message) = WORDS
        .iter()
        .find(|(known, _, _)| *known == code)
        .map_or((LossSeverity::Dropped, ""), |(_, severity, words)| {
            (*severity, *words)
        });
    LossEntry {
        count,
        ..LossEntry::new(code, severity, message)
    }
}

/// Every code of the reader.
#[cfg(test)]
pub(crate) fn codes() -> impl Iterator<Item = &'static str> {
    WORDS.iter().map(|(code, ..)| *code)
}
