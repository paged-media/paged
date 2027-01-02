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

//! Writing a Word document from a Paged document. The document's container
//! is the whole input: the Word package it came from is in it, and what was
//! edited since is what differs from that package.

use docx_lower::ir::{Diagnostic, LossSeverity};
use paged_store::package::{parts_below, read_document};

use crate::parts::{self, WordDocument};
use crate::read::{self, Colors};
use crate::{files, DocSession};

/// What a Word document is written as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Docx,
    /// A document with macros.
    Docm,
}

/// A written document.
#[derive(Debug)]
pub struct Exported {
    pub bytes: Vec<u8>,
    /// The name the Word document saves under; none for a new one.
    pub file_name: Option<String>,
    /// What the file does not say as the document does.
    pub losses: Vec<Diagnostic>,
}

/// Why a document without text is not written.
pub const NO_TEXT: &str = "this document has no text to write into a Word document";
const HAS_MACROS: &str = "this Word document has macros: write it as .docm, which keeps them";
const NO_MACROS: &str = "this document has no macros: write it as .docx";

/// Whether the container `paged` holds a Word document: it came from one, or
/// has one placed in it.
pub fn is_word(paged: &[u8]) -> bool {
    read_document(paged).is_ok_and(|doc| !WordDocument::all(&doc).is_empty())
}

/// A Word file's bytes and its name, where it is known.
pub type NamedFile = (Vec<u8>, Option<String>);

/// The Word file the container `paged` was opened from, or the first one
/// placed in it, as it was then, with its name.
pub fn original(paged: &[u8]) -> Result<Option<NamedFile>, String> {
    let words = WordDocument::all(&read_document(paged)?);
    Ok(words.into_iter().next().and_then(|word| {
        let file = parts_below(paged, parts::PREFIX).remove(&word.label.source_part())?;
        Some((file.to_vec(), word.label.file_name))
    }))
}

/// Write the Word document in the container `paged`: the package it came
/// from with what changed since. It is the one the container was opened
/// from, else the first one placed in it, or the one the frame `of` holds. A
/// container without one is written as a new Word document. Without a
/// `format` it is written as what it came from: with its macros, if it has
/// any. `shown` is the sRGB (`RRGGBB`) every swatch of the document shows as.
pub fn export(
    paged: &[u8],
    format: Option<Format>,
    of: Option<&str>,
    shown: &Colors,
) -> Result<Exported, String> {
    let doc = read_document(paged)?;
    let mut words = WordDocument::all(&doc).into_iter();
    let word = match of {
        Some(frame) => Some(
            words
                .find(|w| w.frame == frame)
                .ok_or_else(|| format!("the frame {frame} holds no Word document"))?,
        ),
        None => words.next(),
    };
    let Some(word) = word else {
        if format == Some(Format::Docm) {
            return Err(NO_MACROS.into());
        }
        let input = read::native(&doc, shown)?;
        if input.stories.is_empty() {
            return Err(NO_TEXT.into());
        }
        let (bytes, left_out) = files::native_docx(&input)?;
        return Ok(exported(bytes, left_out));
    };
    let docx = parts_below(paged, parts::PREFIX)
        .remove(&word.label.source_part())
        .ok_or("the Word file this document came from is missing in it")?;
    let mut session = DocSession::load(&docx)?;
    match (format, session.has_macros()) {
        (Some(Format::Docx), true) => return Err(HAS_MACROS.into()),
        (Some(Format::Docm), false) => return Err(NO_MACROS.into()),
        _ => {}
    }
    session.set_mid_page_columns(word.label.mid_page_columns.unwrap_or(true));
    session.set_placed(word.is_placed());
    let now = read::read(&doc, &word, &session, shown)?;
    let (bytes, kept) = session.save_edited_structure(
        &now.content,
        &now.cells,
        &now.tables,
        &now.colors,
        &now.styles,
        now.layout,
        &now.structure,
    )?;
    let mut out = exported(bytes, now.skips.into_iter().chain(kept).collect());
    out.file_name = word.label.file_name.clone();
    if word.is_placed() {
        let name = word.label.file_name.as_deref().unwrap_or("Word document");
        out.losses.push(Diagnostic::new(
            "docx.save.placed",
            LossSeverity::Info,
            format!("what is written is {name}, placed in this document, not the pages around it"),
        ));
    }
    Ok(out)
}

fn exported(bytes: Vec<u8>, left_out: Vec<String>) -> Exported {
    let loss = |m| Diagnostic::new("docx.save", LossSeverity::Dropped, m);
    Exported {
        bytes,
        file_name: None,
        losses: left_out.into_iter().map(loss).collect(),
    }
}
