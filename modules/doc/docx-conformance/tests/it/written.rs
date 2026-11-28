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

//! The session as the tests use it: `docx_js::DocSession`, with every
//! `.docx` it writes held to the package check
//! ([`package_check::assert_written`]) against the file the session patches.
//! A test file takes `DocSession` from here; everything but the saves is
//! the session's own.

#![allow(dead_code)]

#[path = "../../../../slide/pptx-export/tests/support/package_check.rs"]
pub mod package_check;

use std::collections::BTreeMap;

use docx_export::structure::StructureIn;
use docx_export::{
    CellContentIn, EditSet, StoryContentIn, StyleIn, TableContentIn, TableParagraphs,
};
use docx_js::core::ObjectEdits;
use docx_js::{FileOptions, OpenReport};
pub use package_check::{assert_written, Kind};

type Saved = Result<(Vec<u8>, Vec<String>), String>;

pub struct DocSession(docx_js::DocSession);

impl std::ops::Deref for DocSession {
    type Target = docx_js::DocSession;
    fn deref(&self) -> &docx_js::DocSession {
        &self.0
    }
}

impl std::ops::DerefMut for DocSession {
    fn deref_mut(&mut self) -> &mut docx_js::DocSession {
        &mut self.0
    }
}

/// Whether the bytes are a zip (an OOXML package to compare with).
fn package(bytes: &[u8]) -> Option<&[u8]> {
    bytes.starts_with(b"PK").then_some(bytes)
}

impl DocSession {
    pub fn load(bytes: &[u8]) -> Result<DocSession, String> {
        docx_js::DocSession::load(bytes).map(DocSession)
    }

    /// The file the session holds is written when the opened one is a
    /// template, a macro file or another format: it is checked too.
    #[track_caller]
    pub fn open_file(
        bytes: &[u8],
        name: &str,
        options: FileOptions,
    ) -> Result<(DocSession, OpenReport), String> {
        let (session, report) = docx_js::DocSession::open_file(bytes, name, options)?;
        assert_written(package(bytes), session.source(), Kind::Word);
        Ok((DocSession(session), report))
    }

    #[track_caller]
    fn checked(&self, saved: Saved) -> Saved {
        let (bytes, skips) = saved?;
        assert_written(Some(self.0.source()), &bytes, Kind::Word);
        Ok((bytes, skips))
    }

    #[track_caller]
    pub fn save_edited(&self, edits: &EditSet) -> Saved {
        self.checked(self.0.save_edited(edits))
    }

    #[track_caller]
    pub fn save_object_edits(&self, edits: &ObjectEdits) -> Saved {
        self.checked(self.0.save_object_edits(edits))
    }

    #[track_caller]
    pub fn save_edited_from_content(&self, content: &StoryContentIn) -> Saved {
        self.checked(self.0.save_edited_from_content(content))
    }

    #[track_caller]
    pub fn save_edited_from_content_and_cells(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
    ) -> Saved {
        self.checked(self.0.save_edited_from_content_and_cells(content, cells))
    }

    #[track_caller]
    pub fn save_edited_from_content_cells_and_tables(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[TableContentIn],
        colors: &BTreeMap<String, String>,
    ) -> Saved {
        self.checked(
            self.0
                .save_edited_from_content_cells_and_tables(content, cells, tables, colors),
        )
    }

    #[track_caller]
    pub fn save_edited_from_read(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[TableContentIn],
        colors: &BTreeMap<String, String>,
        layout: TableParagraphs,
    ) -> Saved {
        self.checked(
            self.0
                .save_edited_from_read(content, cells, tables, colors, layout),
        )
    }

    #[track_caller]
    #[allow(clippy::too_many_arguments)]
    pub fn save_edited_full(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[TableContentIn],
        colors: &BTreeMap<String, String>,
        styles: &[StyleIn],
        layout: TableParagraphs,
    ) -> Saved {
        self.checked(
            self.0
                .save_edited_full(content, cells, tables, colors, styles, layout),
        )
    }

    #[track_caller]
    #[allow(clippy::too_many_arguments)]
    pub fn save_edited_structure(
        &self,
        content: &StoryContentIn,
        cells: &[CellContentIn],
        tables: &[TableContentIn],
        colors: &BTreeMap<String, String>,
        styles: &[StyleIn],
        layout: TableParagraphs,
        structure: &StructureIn,
    ) -> Saved {
        self.checked(
            self.0
                .save_edited_structure(content, cells, tables, colors, styles, layout, structure),
        )
    }
}

/// The check itself: it finds each kind of fault, and none in a document
/// Word saved.
mod the_check {
    use super::package_check::{introduced, problems, Kind};
    use docx_conformance::{real_docx_docx, structure_docx};
    use paged_ooxml::OpcPackage;

    /// The fixture with one part replaced.
    fn with(fixture: &[u8], part: &str, change: impl FnOnce(String) -> String) -> Vec<u8> {
        let mut pkg = OpcPackage::read(fixture).unwrap();
        let text = String::from_utf8(pkg.part(part).unwrap().to_vec()).unwrap();
        pkg.set_part(part, change(text).into_bytes());
        pkg.write().unwrap()
    }

    #[track_caller]
    fn finds(original: &[u8], written: &[u8], what: &str) {
        let found = introduced(Some(original), written, Kind::Word);
        assert!(
            found.iter().any(|p| p.contains(what)),
            "expected {what:?} in {found:?}"
        );
    }

    #[test]
    fn sound_documents_have_no_problems() {
        for (name, doc) in [("real", real_docx_docx()), ("structure", structure_docx())] {
            let found = problems(&doc, Kind::Word);
            assert!(found.is_empty(), "{name}: {found:?}");
        }
    }

    #[test]
    fn each_fault_is_found() {
        let doc = structure_docx();
        // A part cut off.
        finds(
            &doc,
            &with(&doc, "word/document.xml", |x| x[..x.len() / 2].to_string()),
            "word/document.xml: XML does not parse",
        );
        // A relationship id used and not declared.
        finds(
            &doc,
            &with(&doc, "word/document.xml", |x| {
                x.replacen(
                    "<w:body>",
                    "<w:body><w:p><w:hyperlink r:id=\"rId999\"><w:r><w:t>x</w:t></w:r></w:hyperlink></w:p>",
                    1,
                )
            }),
            "r:id=\"rId999\" has no relationship",
        );
        // A relationship to a part that is not there, and an id twice.
        let rels = "word/_rels/document.xml.rels";
        finds(
            &doc,
            &with(&doc, rels, |x| {
                x.replacen(
                    "</Relationships>",
                    "<Relationship Id=\"rId998\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/none.png\"/></Relationships>",
                    1,
                )
            }),
            "rId998 targets word/media/none.png, which is not in the package",
        );
        finds(
            &doc,
            &with(&doc, rels, |x| {
                let first = x.find("<Relationship ").unwrap();
                let end = first + x[first..].find("/>").unwrap() + 2;
                let copy = x[first..end].to_string();
                x.replacen("</Relationships>", &format!("{copy}</Relationships>"), 1)
            }),
            "twice",
        );
        // The main part without its content type.
        finds(
            &doc,
            &with(&doc, "[Content_Types].xml", |x| {
                x.replace("wordprocessingml.document.main+xml", "xml")
            }),
            "the main part's content type",
        );
        // An override for a part that is not there.
        finds(
            &doc,
            &with(&doc, "[Content_Types].xml", |x| {
                let mut types =
                    paged_ooxml::content_types::ContentTypes::parse(x.as_bytes()).unwrap();
                types.add_override("/word/none.xml", "application/xml");
                types.render()
            }),
            "override for /word/none.xml, which is not in the package",
        );
        // A footnote id twice.
        let notes = "word/footnotes.xml";
        finds(
            &doc,
            &with(&doc, notes, |x| {
                let at = x.rfind("<w:footnote ").unwrap();
                let end = at + x[at..].find("</w:footnote>").unwrap() + "</w:footnote>".len();
                let copy = x[at..end].to_string();
                format!("{}{copy}{}", &x[..end], &x[end..])
            }),
            "footnote id",
        );
    }

    #[test]
    fn a_fault_the_original_has_is_not_the_writers() {
        let doc = structure_docx();
        let broken = with(&doc, "word/document.xml", |x| x[..x.len() / 2].to_string());
        assert!(!problems(&broken, Kind::Word).is_empty());
        assert!(introduced(Some(&broken), &broken, Kind::Word).is_empty());
    }
}
