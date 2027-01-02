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

//! A Word file as a Paged document, and back (doc ADR 631).
//!
//! [`open`] reads a `.docx`, `.dotx`, `.docm`, `.dotm`, `.rtf`, `.odt` or
//! `.ott` (by its bytes) into a whole `.paged` container: the native pages,
//! the Word package they came from and the embedded faces the document may
//! use. [`export`] writes a `.docx` from such a container and nothing else,
//! whoever edited it, as a targeted patch of the package it came from; a
//! document that came from no Word file is written as a new one. [`place`]
//! makes a Word file page items of another document, [`text_copy`] text at
//! its caret; [`blank()`] makes the Word file a new document starts from. The
//! editor calls them through the wasm surface (`docx-js`), every headless
//! surface through `paged-host`.

mod blank;
mod export;
pub mod files;
pub mod fonts;
mod formats;
mod open;
pub mod parts;
mod place;
mod read;
pub mod session;
pub mod tables;

pub use blank::{blank, Paper};
pub use export::{export, is_word, original, Exported, Format};
pub use files::{FileFormat, OpenReport};
pub use open::{embedded_faces, open, Opened, Report};
pub use parts::WordDocument;
pub use place::{place, text_copy, Placed, Report as PlaceReport, TextCopy};
pub use session::DocSession;
