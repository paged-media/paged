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

//! The private lane: production scripts under `$PAGED_CORPUS_DIR/ids-scripts`
//! (each directory one project), counted as the public census counts. The
//! result stays in the target directory and is never committed.
//!
//! ```sh
//! PAGED_CORPUS_DIR=<corpus root> PAGED_REQUIRE_CORPUS=1 \
//!   cargo nextest run --profile corpus --run-ignored only -p paged-compat-ids-census
//! ```

use std::path::PathBuf;

use paged_compat_ids_census::census::{self, Rules};

#[test]
#[ignore = "corpus: ids-scripts"]
fn the_private_scripts_are_counted() {
    let Some(dir) = paged_test_resources::corpus("ids-scripts", &[]) else {
        return;
    };
    let c = census::of_children(&dir).expect("read the private scripts");
    assert!(c.scripts() > 0, "the ids-scripts lane holds no script");
    let out = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("ids-census-corpus.json");
    std::fs::write(
        &out,
        c.to_json(Rules::LOCAL, "$PAGED_CORPUS_DIR/ids-scripts", "-"),
    )
    .expect("write the private census");
    println!(
        "{} scripts, input sha256 {}; wrote {}",
        c.scripts(),
        c.input_sha256(),
        out.display()
    );
}
