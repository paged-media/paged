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

//! `paged package` — InDesign's File ▸ Package: one folder holding the
//! document, every file its images link to, and the fonts it sets in,
//! with a report of what could not be collected. The collecting is the
//! host's (`paged_host::package`, engine ADR 1317); this command makes
//! the folder, prints the report, and takes the folder back when the
//! package fails.
//!
//! The engine does no I/O (ADR 109), so the collecting happens in the
//! host: the engine is asked for the IDML with its links pointed into the
//! package's `Links/` folder and for the `fonts`, `links` and `inks`
//! collections; the host copies the files. Fonts can only come from the
//! faces this run was given (`--fonts`, `--font-family`, `--font`) —
//! an IDML names its fonts but carries none of them.
//!
//! The folder follows InDesign's own layout: `<name>.idml`, `Links/`,
//! `Document fonts/`, `Instructions.txt` and `<name> Report.txt`. A face
//! whose licence says Restricted (OS/2 `fsType` 2) is not copied and the
//! report says why.
//!
//! Beside them, `<name>.paged`: the whole document, with the module
//! content (the container's `paged/` parts: a sheet, a drawing, a web
//! frame) an IDML cannot carry. It is written by default because a
//! package is the document's archive, and leaving the only lossless copy
//! out would turn the report's "not carried" list into a loss;
//! `--no-paged` leaves it out for a printer who wants the IDML alone.
//! Its links keep the document's own spelling; the IDML's are the ones
//! pointed into `Links/`. `paged-node package` writes the same folder.

use std::path::Path;

use anyhow::{bail, Context, Result};

use crate::engine::Session;
use crate::options::DocumentOptions;

pub use paged_host::package::{FONTS_DIR, LINKS_DIR};

/// What `paged package` writes besides the IDML package.
#[derive(Debug, Clone, Copy, Default)]
pub struct PackageOptions<'a> {
    /// Text for `Instructions.txt`, instead of the default note.
    pub instructions: Option<&'a str>,
    /// Leave out `<name>.paged`.
    pub no_paged: bool,
    /// Print the report as JSON.
    pub json: bool,
}

pub fn run(doc: &Path, opts: &DocumentOptions, out: &Path, pkg: PackageOptions<'_>) -> Result<()> {
    if out.exists()
        && std::fs::read_dir(out)
            .with_context(|| format!("read {}", out.display()))?
            .next()
            .is_some()
    {
        bail!(
            "{} is not empty — a package goes into a new folder",
            out.display()
        );
    }
    // CLI-8: the document opens before the folder is made, and a package
    // that fails after that takes back what it made, so a retry may use
    // the same folder.
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    let existed = out.exists();
    std::fs::create_dir_all(out.join(LINKS_DIR))
        .with_context(|| format!("create {}", out.display()))?;
    let made = out.to_path_buf();
    let host = paged_host::PackageOptions {
        instructions: pkg.instructions.map(str::to_string),
        no_paged: pkg.no_paged,
    };
    let result = out
        .canonicalize()
        .with_context(|| format!("resolve {}", out.display()))
        .and_then(|out| {
            let done = paged_host::package::build(&mut session, doc, &opts.host(), &out, &host)?;
            if pkg.json {
                println!("{}", serde_json::to_string_pretty(&done.report)?);
            } else {
                print!("{}", done.text());
            }
            Ok(())
        });
    if result.is_err() {
        // The folder was new or empty, so all it holds is this run's.
        if existed {
            if let Ok(entries) = std::fs::read_dir(&made) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let _ = if path.is_dir() {
                        std::fs::remove_dir_all(&path)
                    } else {
                        std::fs::remove_file(&path)
                    };
                }
            }
        } else {
            let _ = std::fs::remove_dir_all(&made);
        }
    }
    result
}
