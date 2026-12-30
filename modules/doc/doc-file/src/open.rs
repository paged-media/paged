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

//! Reading a Word file into a whole Paged document.

use docx_lower::ir::{diag, Diagnostic};
use docx_skeleton::{section_frame_id, Built};
use paged_store::fonts::CarriedFace;
use serde::Serialize;

use crate::files::OpenReport;
use crate::parts::{Label, WordDocument};
use crate::DocSession;

/// A Word file as a Paged document.
#[derive(Debug)]
pub struct Opened {
    /// The `.paged` container, with the Word package it came from.
    pub paged: Vec<u8>,
    pub report: Report,
}

/// What opening a file found.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// The format, whether it opened as a new untitled document, and the
    /// name it saves under.
    #[serde(flatten)]
    pub file: OpenReport,
    /// The faces the file embeds, and which of them the document may use.
    pub fonts: Vec<crate::fonts::FaceReport>,
    /// The stories the text is in, one per section that starts a page.
    pub stories: Vec<String>,
    /// The frame the text starts in, which names the Word package.
    pub frame: String,
    /// What the document states differently from Word, or leaves out.
    pub losses: Vec<Diagnostic>,
}

/// Read the Word, RTF or OpenDocument file `file` (its bytes decide) into
/// the document `name`.
pub fn open(bytes: &[u8], file: &str, name: &str) -> Result<Opened, String> {
    let (session, file) = DocSession::open_file(bytes, file)?;
    session.open(name, file)
}

impl DocSession {
    /// The document's pages and stories, natively.
    pub(crate) fn build(&self, name: &str) -> Built {
        docx_skeleton::document(self.model(), &self.lowered(), name, self.options())
    }

    /// The document as a whole Paged document called `name`; `file` is what
    /// reading its file said.
    pub fn open(&self, name: &str, file: OpenReport) -> Result<Opened, String> {
        let lowered = self.lowered();
        let Built {
            mut document,
            stories,
            size,
            losses,
        } = self.build(name);
        let label = Label {
            part: format!(
                "{}/source.docx",
                stories.first().map_or("docx", String::as_str)
            ),
            blocks: Some(lowered.story.blocks.len()),
            sections: Some(stories.clone()),
            file_name: Some(file.save_name.clone()),
            mid_page_columns: Some(self.options().mid_page_columns),
            table_paragraphs: Some(true),
            carries_fonts: Some(true),
            ..Label::default()
        };
        let frame = section_frame_id(0);
        if let Some(first) = document.spreads.first_mut() {
            label.put(&mut first.spread, &frame);
        }

        let fonts = self.embedded_fonts();
        let mut keep = paged_store::fonts::parts(&fonts.usable);
        keep.insert(label.source_part(), self.source().to_vec().into());
        let paged =
            paged_store::package::wrap_document_with_parts(&document, name, size.0, size.1, &keep)
                .map_err(|e| format!("package the document: {e}"))?;

        let mut all: Vec<Diagnostic> = file.notes();
        all.extend(lowered.diagnostics);
        all.extend(losses);
        all.extend(fonts.diagnostics.iter().map(|m| diag::info(m.clone(), 0)));
        Ok(Opened {
            paged,
            report: Report {
                file,
                fonts: fonts.faces,
                stories,
                frame,
                losses: all,
            },
        })
    }
}

/// The faces the Word packages in the container `paged` embed and the
/// document may use: for one saved before it carried them itself.
pub fn embedded_faces(paged: &[u8]) -> Vec<CarriedFace> {
    let Ok(doc) = paged_store::package::read_document(paged) else {
        return Vec::new();
    };
    let parts = paged_store::package::parts_below(paged, crate::parts::PREFIX);
    WordDocument::all(&doc)
        .iter()
        .filter_map(|word| DocSession::load(parts.get(&word.label.source_part())?).ok())
        .flat_map(|session| session.embedded_fonts().usable)
        .collect()
}
