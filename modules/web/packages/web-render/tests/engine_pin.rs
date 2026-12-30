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

//! The versions a web frame's source is stamped with are the ones the
//! engine's workspace builds.

use web_render::source::ENGINE_PIN;

#[test]
fn the_stamp_names_the_locked_versions() {
    let lock = include_str!("../../../../../engine/core/Cargo.lock");
    for (name, version) in ENGINE_PIN {
        let name = if name == "blitz" { "blitz-dom" } else { name };
        let entry = format!("name = \"{name}\"\nversion = \"{version}\"\n");
        assert!(
            lock.contains(&entry),
            "Cargo.lock does not build {name} {version}"
        );
    }
}
