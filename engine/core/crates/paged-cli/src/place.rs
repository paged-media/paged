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

//! `paged place` — put an image file into a graphic frame.
//!
//! **Why a verb for one mutation.** A `placeImage(uri)` link draws from
//! disk where the document is drawn (engine ADR 1330), but a placed
//! picture the document carries goes where the document goes, and
//! `paged.replaceImageBytes(frame, number[])` from a script makes a photo
//! a JS array literal of a quarter of a million integers. Recreating a
//! 47-photo brochure that way is ~35 MB of generated JavaScript to say
//! "this JPEG goes in that frame".
//!
//! So: a command that reads the file and sends the SAME mutation. No
//! new wire kind, no new resolver, no protocol change — the engine's
//! vocabulary is unchanged and `Session::send` is still the only door
//! this crate mutates through.
//!
//! An `.svg` is not a picture for a frame but drawing: it goes through
//! the engine's SVG import (`RequestSvgImport`) as native, editable page
//! items fitted into the frame's box, and replaces the frame. `paged
//! script` does the same for every link `paged.placeImage` names. Both
//! are the host's place (`paged_host::place`, engine ADR 1317); the flags
//! are its `PlaceOptions`.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use paged_host::link::{check_placeable_file, frame_address, parse_transform};
use paged_host::{PlaceOptions, Placed};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

#[allow(clippy::too_many_arguments)]
pub fn run(
    doc: &Path,
    assets: &DocumentOptions,
    frame: &str,
    image: &Path,
    fit: Option<&str>,
    transform: Option<&str>,
    layers: bool,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
) -> Result<()> {
    let bytes = std::fs::read(image).with_context(|| format!("read {}", image.display()))?;
    if !layers {
        check_placeable_file(image, &bytes)?;
    }
    // Parsed before the session opens: a typo in the address should
    // cost a message, not a document load.
    frame_address(frame)?;
    let opts = PlaceOptions {
        fit: fit.map(str::to_string),
        transform: transform.map(parse_transform).transpose()?,
        layers,
    };

    let mut session = Session::new();
    assets.open(&mut session, doc)?;

    let what = match paged_host::place(&mut session, frame, image, bytes, &opts)? {
        // A PSD's layers become frames; the frame they stood in for goes.
        Placed::PsdLayers(done) => {
            for note in &done.notes {
                eprintln!("psd: {note}");
            }
            format!("PSD, {} layers", done.items)
        }
        // An SVG becomes native page items in the frame's box; the
        // frame it stood in for goes.
        Placed::Svg(done) => {
            for note in &done.notes {
                eprintln!("svg: {note}");
            }
            format!("SVG, {} items", done.items)
        }
        // A Word file's text takes the frame's box; the frame goes.
        Placed::Word(done) => {
            for note in &done.notes {
                eprintln!("word: {note}");
            }
            format!("Word document, {} items", done.items)
        }
        Placed::Raster { bytes } => format!("{bytes} bytes"),
    };

    match out {
        // The mutation landed in the loaded model and the process is
        // about to end, which would throw it away. Say so rather than
        // reporting a success the file will not show.
        None => {
            eprintln!(
                "{frame}: {what} placed in the loaded document. \
                 Nothing saved — pass -o to write the result."
            );
            Ok(())
        }
        Some(dest) => {
            let format = crate::export::format_for(dest)?;
            let out_bytes = crate::export::export_bytes(&mut session, format, pdf)?;
            paged_host::write_whole(dest, &out_bytes)?;
            println!(
                "{frame} ← {} ({what}) → {} — {format}, {} bytes",
                image.display(),
                dest.display(),
                out_bytes.len()
            );
            Ok(())
        }
    }
}
