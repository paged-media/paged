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

//! The marks a tagged PDF makes a figure of (engine ADR 1532): around what
//! an item with an alternative text draws, on each page of its spread. A
//! text frame is not a figure: its text is read as text.

use paged_compose::{Figure, StructKey};
use paged_model::{AnchoredFrame, AnchoredFrameKind, FrameRef, Spread};

use super::BuiltPage;

/// Per page of the spread, where the figure opened.
pub(super) type Open = Vec<Option<usize>>;

pub(super) fn begin(spread: &Spread, item: FrameRef, pages: &mut [BuiltPage]) -> Open {
    let id = super::frame_ref_self_id(spread, item);
    let text = id.and_then(|id| spread.alt_texts.get(id));
    let (Some(id), Some(alt), false) = (id, text, matches!(item, FrameRef::TextFrame(_))) else {
        return Open::new();
    };
    let figure = Figure {
        item: id.into(),
        alt: alt.as_str().into(),
        within: None,
    };
    pages
        .iter_mut()
        .map(|p| p.list.begin_figure(&figure))
        .collect()
}

pub(super) fn end(open: Open, pages: &mut [BuiltPage]) {
    for (start, page) in open.into_iter().zip(pages) {
        page.list.end_figure(start);
    }
}

/// The figure of an anchored frame: its own, or that of the group it is in.
pub(super) fn anchored(
    frame: &AnchoredFrame,
    group: Option<Figure>,
    within: StructKey,
) -> Option<Figure> {
    group.or_else(|| {
        let alt = frame.alt_text.as_deref()?;
        (!matches!(frame.frame_kind, AnchoredFrameKind::TextFrame)).then(|| Figure {
            item: frame.self_id.as_deref().unwrap_or_default().into(),
            alt: alt.into(),
            within: Some(within),
        })
    })
}
