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

//! What of a document paints: not the items of a spread without a page,
//! and in print output not the non-printing ones.

use paged_model::Spread;

use crate::{nonprinting_flags, Document};

impl Document {
    /// Engine ADR 1095 — the document as print output sees it: every
    /// non-printing page item hidden, so the build skips it as it skips a
    /// hidden one (InDesign leaves them out of PDF export and print).
    pub fn without_nonprinting(&self) -> Document {
        let mut doc = self.clone();
        let spreads = doc.spreads.iter_mut().map(|s| &mut s.spread);
        let masters = doc.master_spreads.values_mut().map(|m| &mut m.spread);
        for spread in spreads.chain(masters) {
            for (nonprinting, visible) in nonprinting_flags(spread) {
                if nonprinting {
                    *visible = false;
                }
            }
        }
        doc.rebuild_indexes();
        doc
    }

    /// Does a spread that lists no page hold page items? Such items have
    /// nowhere to paint.
    pub fn has_pageless_items(&self) -> bool {
        self.spreads.iter().any(|s| pageless_with_items(&s.spread))
    }

    /// The document without the items of its page-less spreads. The spreads
    /// stay, empty, so every spread keeps its index.
    pub fn without_pageless_items(&self) -> Document {
        let mut doc = self.clone();
        for s in &mut doc.spreads {
            if pageless_with_items(&s.spread) {
                s.spread = Spread {
                    self_id: s.spread.self_id.take(),
                    item_transform: s.spread.item_transform,
                    ..Spread::default()
                };
            }
        }
        doc.rebuild_indexes();
        doc
    }
}

/// A spread without a page that holds page items.
fn pageless_with_items(s: &Spread) -> bool {
    s.pages.is_empty()
        && !(s.text_frames.is_empty()
            && s.rectangles.is_empty()
            && s.ovals.is_empty()
            && s.graphic_lines.is_empty()
            && s.polygons.is_empty()
            && s.groups.is_empty()
            && s.instances.is_empty())
}
