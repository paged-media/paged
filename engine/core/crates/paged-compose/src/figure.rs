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

//! What a page item shows, for a tagged PDF (engine ADR 1532): the commands
//! that draw an item with an alternative text stand between
//! [`DisplayCommand::BeginFigure`] and [`DisplayCommand::EndFigure`].

use std::sync::Arc;

use crate::display_list::{DisplayCommand, DisplayList, StructKey, Transform};

/// An item with an alternative text: [`DisplayList::figures`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Figure {
    /// The item, by its id: one figure, on however many pages it draws.
    pub item: Arc<str>,
    pub alt: Arc<str>,
    /// The paragraph an anchored item stands in.
    pub within: Option<StructKey>,
}

impl DisplayList {
    /// Open `figure`, for [`Self::end_figure`]. A list that captures no
    /// text for a PDF marks no figure either.
    pub fn begin_figure(&mut self, figure: &Figure) -> Option<usize> {
        self.glyph_runs.as_ref()?;
        let start = self.commands.len();
        self.push(DisplayCommand::BeginFigure {
            figure: self.figures.len() as u32,
            transform: Transform::IDENTITY,
        });
        self.figures.push(figure.clone());
        Some(start)
    }

    /// Close the figure opened at `start`. One that drew nothing here (the
    /// item is hidden, or on another page) leaves nothing behind.
    pub fn end_figure(&mut self, start: Option<usize>) {
        let Some(start) = start else { return };
        if self.commands.len() == start + 1 {
            self.commands.pop();
            self.figures.pop();
        } else {
            self.push(DisplayCommand::EndFigure(Transform::IDENTITY));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::display_list::GlyphRunTable;

    #[test]
    fn only_a_list_for_a_pdf_marks_what_was_drawn() {
        let figure = Figure {
            item: "a".into(),
            alt: "A mill".into(),
            within: None,
        };
        let mut list = DisplayList::new();
        assert_eq!(list.begin_figure(&figure), None);
        list.glyph_runs = Some(GlyphRunTable::default());
        let empty = list.begin_figure(&figure);
        list.end_figure(empty);
        assert!(list.commands.is_empty() && list.figures.is_empty());
        let open = list.begin_figure(&figure);
        list.push(DisplayCommand::PopClip(Transform::IDENTITY));
        list.end_figure(open);
        assert!(matches!(
            list.commands[..],
            [
                DisplayCommand::BeginFigure { figure: 0, .. },
                DisplayCommand::PopClip(_),
                DisplayCommand::EndFigure(_)
            ]
        ));
    }
}
