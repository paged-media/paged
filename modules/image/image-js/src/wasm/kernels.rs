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

//! The kernel registry, for the browser.

use super::*;

#[wasm_bindgen]
pub fn kernel_count() -> usize {
    crate::kernel_count()
}

/// Every kernel's assembled WGSL as the pipelines compile it: a JSON object
/// from kernel id to source. A browser's compiler is stricter than the one
/// the native tests validate with (it refuses `a * b ^ c`), so
/// `glue/browser` hands every one of them to a real browser.
#[wasm_bindgen]
pub fn kernel_sources() -> String {
    let all: std::collections::BTreeMap<&str, String> = image_kernels::all_defined()
        .into_iter()
        .map(|def| (def.id, image_kernels::abi::assemble(def)))
        .collect();
    serde_json::to_string(&all).unwrap_or_else(|_| "{}".into())
}
