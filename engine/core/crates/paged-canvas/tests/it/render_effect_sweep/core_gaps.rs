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

//! The core gaps the Direct Layout editor tracks collected (engine ADR
//! 1395) in the sweep: a picture removed or fitted, hidden text shown by
//! the session's view and a spread copied each change what is drawn.

use super::*;

/// A filled rectangle twice as wide as it is tall, holding the sweep's
/// square picture stretched over it, made before the op.
fn seed_picture(m: &mut CanvasModel) -> String {
    let host = add_rect(m, (40.0, 40.0, 240.0, 440.0));
    m.apply_mutation(&Mutation::ReplaceImageBytes {
        element_id: host.clone(),
        bytes: Some(ByteBuf(tiny_png())),
    })
    .expect("seed a picture");
    host
}

pub(super) fn core_gap_cases(c: &mut Vec<Case>) {
    c.push(paints("RemovePicture", "geometry", |m| {
        Mutation::RemovePicture {
            element_id: seed_picture(m),
        }
    }));
    c.push(paints("FitFrame", "geometry", |m| {
        // Stretched over a wide frame, the square picture fitted
        // proportionally is drawn square.
        Mutation::FitFrame {
            element_id: seed_picture(m),
            fit: "Proportionally".into(),
        }
    }));
    c.push(paints("SetHiddenTextView", "text", |m| {
        // Text hidden by a run is drawn again when the session shows it.
        let story = m
            .stories()
            .into_iter()
            .find(|s| s.character_count >= 4)
            .expect("the text fixture has text");
        m.apply_mutation(&Mutation::SetElementProperty {
            element_id: ElementId::StoryRange {
                story_id: story.self_id,
                start: 0,
                end: story.character_count.min(20),
                cell: None,
                paragraph: None,
            },
            path: paged_mutate::PropertyPath::CharacterHidden,
            value: paged_mutate::Value::Bool(true),
        })
        .expect("hide some text");
        Mutation::SetHiddenTextView { show: Some(true) }
    }));
    c.push(paints("DuplicateSpread", "layout", |m| {
        Mutation::DuplicateSpread {
            spread: first_page(m).0,
        }
    }));
}
