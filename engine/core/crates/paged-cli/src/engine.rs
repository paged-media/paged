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

//! One door to the engine, and it is the editor's own: the application
//! host's document session (`paged_host::DocSession`, engine ADR 1317).
//!
//! The rule it holds for this crate: **anything that mutates state, or
//! that consumes session state, goes through [`Session::send`]. Nothing
//! in the CLI calls `CanvasModel::load` or `apply_mutation` itself.**
//! Pure reads with no wire kind go through [`Session::model`]. Its
//! notices go to standard error, between the engine's own lines.

pub use paged_host::DocSession as Session;
