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

//! The hash of a placed table's content.
//!
//! A placed table's binding records a hash of what the table shows, and the
//! content itself is kept in the document under that hash. Documents carry
//! hashes a JavaScript build took of this JSON, so the text must be the same
//! byte for byte ([`js_json`]): a number must read back as the one written.

pub use paged_fmt::js_json::js_json;
use serde::Serialize;

/// The hash a binding records of `value` (FNV-1a, 32 bit, hex): whether the
/// page shows what the workbook gives now. Not cryptographic.
pub fn content_hash<T: Serialize + ?Sized>(value: &T) -> String {
    text_hash(&js_json(value))
}

/// The hash of a value already written ([`js_json`]).
pub fn text_hash(json: &str) -> String {
    format!("{:08x}", paged_pixel::fnv1a_32_utf16(json))
}
