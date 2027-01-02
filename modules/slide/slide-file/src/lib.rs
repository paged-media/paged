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

//! A PowerPoint file as a Paged document, and back (slide ADR 728).
//!
//! [`open`] reads a `.pptx`, `.potx` or `.ppsx` into a whole `.paged`
//! container: the native slides, the source deck they came from, the import
//! report, the charts' workbooks, the review comments and the embedded faces
//! the document may use. [`export`] writes a deck from such a container and
//! nothing else, whoever edited it. [`blank()`] makes the deck a new
//! presentation starts from. The editor calls them through the wasm surface
//! (`slide-js`), every headless surface through `paged-host`.

mod blank;
pub mod comments;
mod export;
mod open;
pub mod parts;
mod report;

pub use blank::blank;
pub use export::{export, is_deck, plan, Exported, NOT_FROM_A_DECK};
pub use open::{deck_faces, embedded_faces, open, Face, Opened};
pub use pptx_export::presentation::Format;
pub use report::{ChartReport, FaceReport, ItemReport, Report, SlideReport};
