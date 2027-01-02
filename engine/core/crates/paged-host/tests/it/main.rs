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

//! The integration tests of `paged-host`, built as one test binary. Each
//! file in this directory is a module; a new test file gets a `mod` line
//! below.

mod app;
mod data;
mod data_merge;
mod decks;
mod draw_commands;
mod earlier_widths;
mod files;
mod font_soak;
mod fonts;
mod image;
mod links;
mod modules;
mod parity;
mod pictures;
mod relink;
mod render_all;
mod sheet;
mod sheet_comments;
mod template;
mod viewer;
mod web_frames;
mod words;
mod workbooks;
mod xml;
