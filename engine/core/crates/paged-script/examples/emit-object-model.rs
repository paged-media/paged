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

//! Emit the description of paged's object model (engine ADR 1322), the
//! committed `docs/reference/object-model.json`:
//!
//! ```sh
//! cargo run -p paged-script --example emit-object-model > docs/reference/object-model.json
//! ```
//!
//! `the_object_model_description_is_current` fails while it is stale.

fn main() {
    let json = serde_json::to_string_pretty(&paged_script::object_model::description())
        .expect("serialise the object model");
    println!("{json}");
}
