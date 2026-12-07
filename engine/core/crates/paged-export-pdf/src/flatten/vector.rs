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

//! The vector flattener (engine ADR 1337).

use paged_compose::DisplayList;

use super::{Classification, FlatOp};
use crate::ExportInput;

/// The opaque pieces that replace the transparent atom `k`, or why it
/// cannot be replaced by any.
pub(crate) fn decompose(
    _input: &ExportInput<'_>,
    _list: &DisplayList,
    _classification: &Classification,
    _k: usize,
) -> Result<Vec<FlatOp>, &'static str> {
    Err("not decomposed yet")
}
