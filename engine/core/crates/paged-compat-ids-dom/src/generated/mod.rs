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

//! The object model's tables, written by `dom-gen` from `dom/` (engine ADR
//! 1320). Edit the description and run
//! `cargo run -p paged-compat-ids-dom --bin dom-gen`; a test fails while
//! these files are stale.

#[rustfmt::skip]
mod classes;
#[rustfmt::skip]
mod enums;
#[rustfmt::skip]
mod errors;

pub use classes::{CLASSES, COLLECTIONS};
pub use enums::ENUMS;
pub use errors::ERRORS;
