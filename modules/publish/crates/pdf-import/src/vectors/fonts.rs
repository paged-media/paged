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

//! The fonts a file's pages are set in, by the key of their dictionary: a
//! run of text names its font by that key, and nothing else tells two fonts
//! apart that the file does not embed (both draw with one substitute).

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use hayro_interpret::hayro_syntax::object::dict::keys::{
    BASE_FONT, DESCENDANT_FONTS, FLAGS, FONT_DESC, FONT_FAMILY, FONT_FILE2, FONT_FILE3,
    FONT_WEIGHT, ITALIC_ANGLE,
};
use hayro_interpret::hayro_syntax::object::{Array, Dict, Name, Stream, String as Text};
use hayro_interpret::CacheKey;

use super::ir::{FontFace, TextItem};
use super::{glyph_name_text, strip_subset};

/// The fonts met so far.
#[derive(Clone, Default)]
pub struct Fonts(Rc<RefCell<HashMap<u128, Rc<Font>>>>);

struct Font {
    face: FontFace,
    /// The embedded program, for the names it gives its glyphs.
    program: Option<Vec<u8>>,
}

impl Fonts {
    /// Remember the font `dict` describes; its key.
    pub(super) fn key(&self, dict: &Dict<'_>) -> u128 {
        let key = dict.cache_key();
        let mut fonts = self.0.borrow_mut();
        fonts
            .entry(key)
            .or_insert_with(|| Rc::new(Font::read(dict)));
        key
    }

    /// The font the run `t` is set in; a run of a font the page does not
    /// have is drawn in Helvetica.
    pub(crate) fn of(&self, t: &TextItem) -> FontFace {
        let font = t.font_key.and_then(|k| self.0.borrow().get(&k).cloned());
        font.map_or_else(|| FontFace::named("Helvetica"), |f| f.face.clone())
    }

    /// The PostScript name of the font `key`.
    pub(crate) fn name(&self, key: u128) -> Option<String> {
        let fonts = self.0.borrow();
        fonts.get(&key).map(|f| f.face.postscript_name.clone())
    }

    /// The text that the name the font `key` gives its glyph `gid` spells.
    pub(crate) fn glyph_text(&self, key: u128, gid: u32) -> Option<String> {
        let font = self.0.borrow().get(&key).cloned()?;
        glyph_name_text(font.program.as_deref()?, gid)
    }
}

impl Font {
    fn read(dict: &Dict<'_>) -> Font {
        // A composite font's own name ends in its encoding's; the font it is
        // made of has the plain name and the descriptor.
        let part = dict
            .get::<Array<'_>>(DESCENDANT_FONTS)
            .and_then(|a| a.iter::<Dict<'_>>().next());
        let font = part.as_ref().unwrap_or(dict);
        let base = font
            .get::<Name<'_>>(BASE_FONT)
            .or_else(|| dict.get::<Name<'_>>(BASE_FONT));
        let name = base.map(|n| strip_subset(n.as_str())).unwrap_or_default();
        let desc = font.get::<Dict<'_>>(FONT_DESC).unwrap_or_default();
        let flags = desc.get::<i32>(FLAGS).unwrap_or(0);
        let leans = desc.get::<f32>(ITALIC_ANGLE).unwrap_or(0.0).abs() > 0.1;
        let lower = name.to_ascii_lowercase();
        let family = desc
            .get::<Text<'_>>(FONT_FAMILY)
            .and_then(|f| std::str::from_utf8(f.as_bytes()).ok().map(str::to_string));
        let program = desc
            .get::<Stream<'_>>(FONT_FILE3)
            .or_else(|| desc.get::<Stream<'_>>(FONT_FILE2))
            .and_then(|s| Some(s.decoded().ok()?.into_owned()));
        Font {
            face: FontFace {
                family,
                weight: desc.get::<f32>(FONT_WEIGHT).map(|w| w as u32),
                italic: leans
                    || flags & (1 << 6) != 0
                    || lower.contains("italic")
                    || lower.contains("oblique"),
                serif: flags & (1 << 1) != 0,
                postscript_name: name,
            },
            program,
        }
    }
}
