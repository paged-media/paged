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

//! A story's character range in the text operations' space.

use crate::mutate::char_to_content_offset;

/// The `[start, end)` of a story's character range (the space a story
/// range counts in: characters, no paragraph marks) in the space the text
/// operations count in (UTF-8 bytes and a mark per paragraph break); the
/// whole story without a range. A range that starts at a paragraph's end
/// starts at the next paragraph's first character, so writing a paragraph
/// range replaces that paragraph and keeps the break before it.
pub(crate) fn content_span(story: &paged_model::Story, range: Option<(u32, u32)>) -> (u32, u32) {
    let chars: Vec<char> = story
        .paragraphs
        .iter()
        .flat_map(|p| p.runs.iter())
        .flat_map(|r| r.text.chars())
        .collect();
    let len = chars.len() as u32;
    let end_of = |c: u32| char_to_content_offset(&story.paragraphs, c.min(len));
    let start_of = |c: u32| match chars.get(c as usize) {
        Some(ch) => end_of(c + 1) - ch.len_utf8() as u32,
        None => end_of(c),
    };
    match range {
        Some((a, b)) => (start_of(a.min(len)), end_of(b)),
        None => (start_of(0), end_of(len)),
    }
}
