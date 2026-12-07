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

use anyhow::Result;

use crate::engine::Session;
use crate::options::DocumentOptions;

pub use paged_host::package::{FONTS_DIR, LINKS_DIR};

/// What `paged package` writes: the host's options, and how it prints.
#[derive(Debug, Clone, Default)]
pub struct PackageOptions {
    pub host: paged_host::PackageOptions,
    /// Print the report as JSON.
    pub json: bool,
}

/// The package's PDF: with `--pdf`, the PDF flags' options; without it,
/// none, and a PDF flag set without it is refused rather than ignored.
pub fn pdf_options(
    pdf: bool,
    flags: &crate::export::PdfOptions,
) -> Result<Option<paged_host::PdfExportOptions>> {
    let options = flags.host()?;
    if pdf {
        return Ok(Some(options));
    }
    if options != paged_host::PdfExportOptions::default() {
        anyhow::bail!("the PDF flags shape the package's PDF: add --pdf");
    }
    Ok(None)
}

pub fn run(doc: &Path, opts: &DocumentOptions, out: &Path, pkg: PackageOptions) -> Result<()> {
    // CLI-8: a folder that cannot take the package is refused before the
    // document opens; the host's package makes it, and takes back what it
    // made when the package fails.
    paged_host::package::check_folder(out)?;
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    let done =
        paged_host::package::into_folder(&mut session, doc, &opts.host(), out, &pkg.host, &[])?;
    if pkg.json {
        println!("{}", serde_json::to_string_pretty(&done.report)?);
    } else {
        print!("{}", done.text());
    }
    Ok(())
}
