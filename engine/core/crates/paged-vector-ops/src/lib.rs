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

//! The geometry of the drawing operations (engine ADR 1550). An operation of
//! `paged-canvas` reads the document, asks a function here what follows, and
//! answers the wire operations that draw it. Nothing here knows a document;
//! coordinates are `f64` in whatever space the caller works in.

pub mod along;
pub mod blend;
pub mod compound;
pub mod cut;
pub mod distort;
pub mod envelope;
pub mod erase;
pub mod join;
pub mod live_paint;
pub mod locate;
pub mod nib;
pub mod parametric;
pub mod path;
pub mod perspective;
pub mod placing;
pub mod reshape;
pub mod shapes;
pub mod symbolism;

pub use path::{Node, Table, P};
