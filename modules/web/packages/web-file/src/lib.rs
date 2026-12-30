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

//! paged.web for every surface without an editor (web ADR 418).
//!
//! A web frame is an ordinary frame with HTML on its label. The editor's
//! bundle lays it out with `web-render` in the browser; a native host does
//! the same here, from the same source model, overflow policies and bake
//! planner, so a page is one page wherever it is drawn:
//!
//! - [`Inputs::read`] and [`Inputs::draw`]: the frames of a document as
//!   scene layers, which change nothing in it;
//! - [`bake`]: a frame's content as native page items;
//! - [`open`], [`place`]: an HTML file as a document and in a frame;
//! - [`objects`]: a document as the module's object rules read it, and what
//!   they decide as the engine's steps.
//!
//! Nothing here reaches a network. What a source names comes from the
//! document's container, its placed pictures and its faces.

mod bake;
mod draw;
mod file;
mod named;
pub mod objects;
mod source;

pub use bake::{bake, kept_faces, Baked};
pub use draw::{Drawn, DrawnFrame, Face, Inputs, Problem};
pub use file::{open, place, Opened, Placing};
pub use source::{web_frames, WebFrame, LABEL};

/// Reads a file an HTML file names, by its path from the file's folder.
pub type Beside<'a> = &'a dyn Fn(&str) -> Option<Vec<u8>>;
