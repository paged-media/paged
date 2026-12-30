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

//! The module's object model on its own data (image ADR 497): what an
//! address's path reads and writes in a frame's image, the revisions a
//! document stores of it, and the typed commands as operations. The editor's
//! bundle reaches it through the wasm, the native host directly; neither
//! holds a rule of its own.

pub mod adjust_rows;
mod canvas;
pub mod commands;
mod edit;
mod filter;
mod frame;
mod read;
pub mod record;
mod selection;
mod source;

pub use canvas::QUARTER_TURNS;
pub use edit::{Kind, ObjectOp};
pub use filter::GivenSelection;
pub use frame::{Frame, Plan, StoredRevision, NEEDS_A_DEVICE};
pub use read::Read;
pub use selection::Selection;
pub use source::Blobs;

use crate::ingest::IngestError;

/// The engine's reason, without the stage it comes from.
fn why(e: IngestError) -> String {
    match e {
        IngestError::Decode(why) | IngestError::Unsupported(why) | IngestError::Pipeline(why) => {
            why
        }
    }
}
