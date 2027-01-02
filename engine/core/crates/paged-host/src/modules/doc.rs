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

//! The doc module without an editor (doc ADR 632): the Word documents'
//! objects and commands of `doc-model`, answered from the document, and the
//! Word files it writes.

mod fields;

use std::sync::LazyLock;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde_json::{json, Map, Value};

use super::fields::FieldKind;
use super::manifest::Manifest;
use super::model::{file, Held, Modeled};
use super::{failed, Answer, Module, Object, Op, Read};
use crate::DocSession;

const WORD: Modeled = Modeled {
    id: "media.paged.doc",
    model: doc_model::model,
};

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        include_str!("../../../../../../modules/doc/packages/doc-bundle/manifest.json"),
        &[],
    )
});

pub(super) struct Doc;

const CHARACTERS: &str = "it formats the text selected in the editor; a program sets the same \
                          properties on a range of a story (`story:<id>/<start>-<end>`)";
const PARAGRAPHS: &str = "it formats the paragraphs selected in the editor; a program sets the \
                          same properties on a range of a story (`story:<id>/<start>-<end>`)";
const LISTS: &str =
    "it makes a list of the paragraphs selected in the editor; a program applies a \
                     paragraph style of a list, or sets the paragraphs' list properties";
const STYLES: &str =
    "it takes a style from the text selected in the editor; a program creates and \
                      edits styles as objects";
const PAINTER: &str = "it keeps or pastes the look of the text selected in the editor";
const BREAKS: &str = "it breaks at the editor's caret; a program calls `paged.insertBreak` with a \
                      story and an offset";
const HEADERS: &str = "it acts on the section the editor's caret is in; a program calls \
                       `paged.setSectionHeaders` with the section's story";
const REFERENCES: &str = "it inserts at the editor's caret, or changes what is there; a program \
                          inserts notes, fields, bookmarks and tables of contents by operations \
                          with a story and an offset";
const HEADER_FRAMES: &str = "it moves the editor to a header or footer and back; a program writes \
                             the story the lookup `sectionHeaders` names";
const STEPS: &str = "it moves the editor to a change or a comment; a program lists the \
                     collections trackedChanges and comments";
const VIEWS: &str = "it opens or moves a view of the editor";

impl Module for Doc {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[
            ("word.bold", CHARACTERS),
            ("word.italic", CHARACTERS),
            ("word.underline", CHARACTERS),
            ("word.doubleUnderline", CHARACTERS),
            ("word.strikethrough", CHARACTERS),
            ("word.subscript", CHARACTERS),
            ("word.superscript", CHARACTERS),
            ("word.allCaps", CHARACTERS),
            ("word.smallCaps", CHARACTERS),
            ("word.hidden", CHARACTERS),
            ("word.highlight", CHARACTERS),
            ("word.shading", CHARACTERS),
            ("word.growFont", CHARACTERS),
            ("word.shrinkFont", CHARACTERS),
            ("word.clearCharacter", CHARACTERS),
            ("word.alignLeft", PARAGRAPHS),
            ("word.alignCenter", PARAGRAPHS),
            ("word.alignRight", PARAGRAPHS),
            ("word.justify", PARAGRAPHS),
            ("word.spaceBefore", PARAGRAPHS),
            ("word.increaseIndent", PARAGRAPHS),
            ("word.decreaseIndent", PARAGRAPHS),
            ("word.lineSpacing1", PARAGRAPHS),
            ("word.lineSpacing15", PARAGRAPHS),
            ("word.lineSpacing2", PARAGRAPHS),
            ("word.borderBottom", PARAGRAPHS),
            ("word.borderBox", PARAGRAPHS),
            ("word.borderNone", PARAGRAPHS),
            ("word.clearParagraph", PARAGRAPHS),
            ("word.heading1", PARAGRAPHS),
            ("word.heading2", PARAGRAPHS),
            ("word.heading3", PARAGRAPHS),
            ("word.normal", PARAGRAPHS),
            ("word.bullets", LISTS),
            ("word.numbering", LISTS),
            ("word.listLevelDown", LISTS),
            ("word.listLevelUp", LISTS),
            ("word.restartNumbering", LISTS),
            ("word.continueNumbering", LISTS),
            ("word.listOutline", LISTS),
            ("word.listLegal", LISTS),
            ("word.listBullets", LISTS),
            ("word.styleUpdate", STYLES),
            ("word.styleModify", STYLES),
            ("word.styleNew", STYLES),
            ("word.applyStyles", STYLES),
            ("word.copyFormat", PAINTER),
            ("word.pasteFormat", PAINTER),
            ("word.pageBreak", BREAKS),
            ("word.sectionNextPage", BREAKS),
            ("word.sectionOddPage", BREAKS),
            ("word.sectionEvenPage", BREAKS),
            ("word.sectionContinuous", BREAKS),
            ("word.differentFirstPage", HEADERS),
            ("word.differentOddEven", HEADERS),
            ("word.linkToPrevious", HEADERS),
            ("word.editHeader", HEADER_FRAMES),
            ("word.editFooter", HEADER_FRAMES),
            ("word.closeHeaderFooter", HEADER_FRAMES),
            (
                "word.pageSetup",
                "it opens a dialog for the page in view; a program calls `paged.setPageSetup`",
            ),
            ("word.footnote", REFERENCES),
            ("word.endnote", REFERENCES),
            ("word.updateFields", REFERENCES),
            ("word.toggleFieldCodes", REFERENCES),
            ("word.insertToc", REFERENCES),
            ("word.updateToc", REFERENCES),
            ("word.insertPageNumber", REFERENCES),
            ("word.insertPageCount", REFERENCES),
            ("word.insertDate", REFERENCES),
            ("word.crossReference", REFERENCES),
            ("word.field", REFERENCES),
            ("word.bookmark", REFERENCES),
            ("word.indexEntry", REFERENCES),
            ("word.showHidden", VIEWS),
            (
                "review.newComment",
                "it comments on the text selected in the editor; a program calls \
                 `paged.insertComment` with a story and a range",
            ),
            ("review.nextChange", STEPS),
            ("review.previousChange", STEPS),
            ("review.nextComment", STEPS),
            ("review.previousComment", STEPS),
            ("review.showReview", VIEWS),
            ("storyView", VIEWS),
            ("storyMap", VIEWS),
            ("nextOverset", VIEWS),
        ]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        WORD.get(doc, object, path)
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        WORD.list(doc, kind, within)
    }

    fn host_of(&self, _doc: &mut DocSession, object: &Object) -> Option<String> {
        let frame = object.id.split('/').next()?;
        Some(format!("frame:{frame}"))
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        WORD.write(doc, ops)
    }

    fn fields(&self) -> &'static [FieldKind] {
        fields::FIELDS
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        match name {
            "exportDocx" => {
                let named = WORD.run(doc, "named", args, &mut Held::default())?;
                word_file(doc, named["frame"].as_str())
            }
            "saveAsDocx" => word_file(doc, None),
            "exportOriginal" => {
                let paged = crate::export::export_paged(doc).map_err(failed)?;
                let (bytes, name) = doc_file::original(&paged)
                    .map_err(failed)?
                    .ok_or_else(|| failed("this document was not opened from a file"))?;
                Ok(named_file(&bytes, name.as_deref()))
            }
            name => {
                let data = file(args.get("bytes"))?;
                let mut held = Held {
                    data,
                    ..Held::default()
                };
                let mut done = WORD.run(doc, name, args, &mut held)?;
                // What the editor's panel tells of a placed file.
                if let Some(done) = done.as_object_mut() {
                    done.remove("report");
                }
                Ok(done)
            }
        }
    }
}

/// The Word document on the frame `of`, or the one the document is, as a
/// Word file.
fn word_file(doc: &mut DocSession, of: Option<&str>) -> Answer<Value> {
    let out = crate::files::word(doc, None, of).map_err(failed)?;
    Ok(named_file(&out.bytes, out.file_name.as_deref()))
}

fn named_file(bytes: &[u8], name: Option<&str>) -> Value {
    json!({ "bytes": STANDARD.encode(bytes), "fileName": name.unwrap_or("document.docx") })
}
