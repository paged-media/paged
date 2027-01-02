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

//! What Enter carries on to the paragraph it starts (engine ADR 1018, amendment 1).

use paged_model::{CharacterRun, Paragraph};

/// The formatting of the paragraph after `para`, and of what is typed in it
/// while it is empty: `para`'s own and that of `typed`, its runs up to the
/// caret's, or `next_style` and nothing else. What marks one place stays where it is: a drop cap, a break before
/// the paragraph, a list's new count, a link, a comment.
pub(super) fn following(
    para: &Paragraph,
    typed: &[CharacterRun],
    next_style: Option<String>,
) -> (Paragraph, Option<CharacterRun>) {
    if let Some(style) = next_style {
        let fresh = Paragraph {
            paragraph_style: Some(style),
            ..Default::default()
        };
        return (fresh, None);
    }
    let format = Paragraph {
        start_paragraph: None,
        numbering_start_at: None,
        numbering_continue: para.numbering_continue.filter(|continues| *continues),
        drop_cap_characters: 0,
        drop_cap_lines: 0,
        drop_cap_detail: 0,
        // What the paragraph holds.
        runs: Vec::new(),
        anchored_frames: Vec::new(),
        anchored_frame_offsets: Vec::new(),
        table: None,
        table_anchor: None,
        footnotes: Vec::new(),
        endnote_references: Vec::new(),
        endnote_ranges: Vec::new(),
        notes: Vec::new(),
        tracked_deletions: Vec::new(),
        index_markers: Vec::new(),
        toc: None,
        mark_revision: None,
        props_change: None,
        equations: Vec::new(),
        ..para.clone()
    };
    (format, typing_run(typed))
}

/// An empty run formatted as the last of `runs`; `None` when that is no
/// formatting. A link's look is the link's: the text before it counts, or
/// where there is none, the link's without its character style.
pub(super) fn typing_run(runs: &[CharacterRun]) -> Option<CharacterRun> {
    let last = runs.last()?;
    let unlinked = runs.iter().rfind(|r| r.hyperlink_source.is_none());
    let run = unlinked.unwrap_or(last);
    let plain = CharacterRun::default();
    let format = CharacterRun {
        text: String::new(),
        character_style: unlinked.and_then(|r| r.character_style.clone()),
        nested_character_style: None,
        ruby_flag: None,
        ruby_type: None,
        ruby_string: None,
        hyperlink_source: None,
        text_variable: None,
        placeholder: None,
        field: None,
        revision: None,
        format_change: None,
        comments: Vec::new(),
        control: None,
        labels: Default::default(),
        ..run.clone()
    };
    (!super::runs_mergeable(&format, &plain)).then_some(format)
}
