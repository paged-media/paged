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

//! Emit the CLI ↔ scripting parity table (engine ADR 1323), the committed
//! `docs/reference/cli-script-parity.json`:
//!
//! ```sh
//! cargo run -p paged-cli --example emit-cli-script-parity > docs/reference/cli-script-parity.json
//! ```
//!
//! `the_parity_table_is_current` fails while it is stale.

fn main() {
    let json = serde_json::to_string_pretty(&paged_cli::parity::table())
        .expect("serialise the parity table");
    println!("{json}");
}
