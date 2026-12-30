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
//! What the file is, its content says (engine ADR 1537). A drawing (SVG,
//! DXF; with `--artwork` a PDF's page or an EPS) is not a picture for a
//! frame: it lands as native, editable page items fitted into the frame's
//! box and replaces the frame. `paged script` does the same for every link
//! `paged.placeImage` names. Both are the host's place
//! (`paged_host::place`, engine ADR 1317); the flags are its
//! `PlaceOptions`.

use std::num::NonZeroU32;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use paged_host::link::{check_placeable, frame_address, parse_transform};
use paged_host::{PlaceOptions, Placed};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// `paged place`'s flags.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct PlaceFlags {
    /// `<FrameFittingOption>` fitting mode, e.g. FillProportionally.
    #[arg(long)]
    fit: Option<String>,
    /// The placed image's own transform, `a,b,c,d,tx,ty` — how a
    /// crop is expressed exactly rather than approximated by a fit.
    #[arg(long, value_name = "A,B,C,D,TX,TY")]
    transform: Option<String>,
    /// The page of a PDF or an Illustrator file, from 1 (default the
    /// first).
    #[arg(long, value_name = "N")]
    page: Option<NonZeroU32>,
    /// A PDF's or an Illustrator file's page, or an EPS, as page items to
    /// edit instead of a picture in the frame: paths, pictures and text,
    /// fitted into the frame's box; the frame goes. An SVG and a DXF
    /// always are.
    #[arg(long, conflicts_with_all = ["fit", "transform", "layers"])]
    artwork: bool,
    /// A PSD's LAYERS as frames (engine ADR 1099): each pixel layer a
    /// frame with its pixels, blend mode, opacities and layer style,
    /// the canvas's top-left at the frame's; the frame goes.
    #[arg(long)]
    layers: bool,
    /// The sheet of a workbook to place from (default the first one shown).
    #[arg(long, value_name = "NAME")]
    sheet: Option<String>,
    /// The cells of a workbook to place, as a table: `B2:D9`, a name or a
    /// table (default all that are used).
    #[arg(long, value_name = "CELLS")]
    range: Option<String>,
    /// A chart of a workbook instead of cells, from 1: the sheet's, or the
    /// workbook's when no `--sheet` is given.
    #[arg(long, value_name = "N", conflicts_with_all = ["range", "headings", "gridlines"])]
    chart: Option<NonZeroU32>,
    /// The sheet's row numbers and column letters around the cells.
    #[arg(long)]
    headings: bool,
    /// The sheet's gridlines between the cells.
    #[arg(long)]
    gridlines: bool,
}

impl PlaceFlags {
    /// The options these flags spell; a CSV is read in the language the
    /// document's own flag names.
    fn options(&self, csv_locale: Option<&String>) -> Result<PlaceOptions> {
        Ok(PlaceOptions {
            fit: self.fit.clone(),
            transform: self.transform.as_deref().map(parse_transform).transpose()?,
            page: self.page,
            artwork: self.artwork,
            layers: self.layers,
            sheet: self.sheet.clone(),
            range: self.range.clone(),
            chart: self.chart,
            headings: self.headings,
            gridlines: self.gridlines,
            csv_locale: csv_locale.cloned(),
        })
    }
}

pub fn run(
    doc: &Path,
    assets: &DocumentOptions,
    frame: &str,
    image: &Path,
    flags: &PlaceFlags,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
) -> Result<()> {
    let bytes = std::fs::read(image).with_context(|| format!("read {}", image.display()))?;
    // Checked before the session opens: a typo in the address or a file
    // that cannot be placed should cost a message, not a document load.
    let opts = flags.options(assets.csv_locale.as_ref())?;
    check_placeable(image, &bytes, &opts)?;
    frame_address(frame)?;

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
        // A drawing becomes native page items in the frame's box; the
        // frame it stood in for goes.
        Placed::Artwork(format, done) => {
            for note in &done.notes {
                eprintln!("{}: {note}", format.name);
            }
            format!("{}, {} items", format.label, done.items)
        }
        // A Word file's text takes the frame's box; the frame goes.
        Placed::Word(done) => {
            for note in &done.notes {
                eprintln!("word: {note}");
            }
            format!("Word document, {} items", done.items)
        }
        // A workbook's cells as a table, or a chart, take the frame's place.
        Placed::Workbook(done) => {
            for note in &done.notes {
                eprintln!("workbook: {note}");
            }
            format!("workbook, {} items", done.items)
        }
        // HTML is the frame's own content.
        Placed::Html(notes) => {
            for note in notes {
                eprintln!("html: {note}");
            }
            "HTML".into()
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
