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

//! A workbook on the page (sheet ADR 537): what a placed range or chart
//! writes into a document, as the engine's own operations.
//!
//! Everything here is a function from content to operations. Who drives it
//! reads what the document holds (its swatches, where a frame stands), and
//! applies the result: the application host natively, the editor's bundle
//! through the module's wasm.

pub mod art;
pub mod binding;
pub mod cell_text;
pub mod chart;
pub mod content;
pub mod doors;
pub mod edits;
pub mod json;
pub mod layout;
pub mod measure;
pub mod orientation;
pub mod palette;
pub mod place;
pub mod refresh;
pub mod shapes;
pub mod table;
pub mod threads;
