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

//! The writer as the tests call it: `export` and `export_with` of
//! `pptx-export`, with every deck they write held to
//! [`package_check::assert_written`] against the deck it was written from.

#![allow(dead_code)]

pub mod package_check;

use package_check::{assert_written, Kind};
use pptx_export::{ExportPlan, Exported};

/// [`pptx_export::export`], its deck checked.
#[track_caller]
pub fn export(original: &[u8], plan: &ExportPlan) -> Result<Exported, String> {
    export_with(original, plan, None)
}

/// [`pptx_export::export_with`], its deck checked.
#[track_caller]
pub fn export_with(
    original: &[u8],
    plan: &ExportPlan,
    document: Option<&[u8]>,
) -> Result<Exported, String> {
    let out = pptx_export::export_with(original, plan, document)?;
    assert_written(Some(original), &out.bytes, Kind::PowerPoint);
    Ok(out)
}
