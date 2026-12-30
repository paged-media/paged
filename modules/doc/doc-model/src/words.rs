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

//! The Word documents of a Paged document, and what is in their files.

use std::cell::RefCell;
use std::rc::Rc;

use doc_file::parts::{Label, LABEL_KEY};
use doc_file::{DocSession, WordDocument};
use docx_lower::ir::LoweredDoc;
use serde_json::{json, Value};
use sha2::{Digest as _, Sha256};

use crate::objects::Id;
use crate::{failed, invalid, text, unknown, Answer, Args, From, Read, DOC};

/// A Word document: the frame that names it, as the wire has it, and what its
/// label says.
#[derive(Debug, Clone)]
pub(crate) struct Word {
    pub item: Value,
    pub document: WordDocument,
}

impl Word {
    pub fn frame(&self) -> &str {
        &self.document.frame
    }

    pub fn label(&self) -> &Label {
        &self.document.label
    }

    /// Its Word file, read as this document was made of it.
    pub fn session(&self, docx: &[u8]) -> Result<DocSession, String> {
        let mut session = DocSession::load(docx)?;
        session.set_mid_page_columns(self.label().mid_page_columns.unwrap_or(true));
        session.set_placed(self.document.is_placed());
        Ok(session)
    }
}

fn hex(bytes: &[u8]) -> String {
    let hash = Sha256::digest(bytes);
    hash.iter().map(|b| format!("{b:02x}")).collect()
}

/// The name a Word file an edit made is stored under: its content's.
pub(crate) fn source_name(docx: &[u8]) -> String {
    format!("sources/{}.docx", hex(docx))
}

fn is_named_by_content(part: &str) -> bool {
    let name = part.strip_prefix("sources/");
    let name = name.and_then(|n| n.strip_suffix(".docx"));
    name.is_some_and(|n| n.len() == 64 && n.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// How many Word files' texts are kept.
const KEPT: usize = 8;

thread_local! {
    /// The texts of the Word files read last, by the files' content and how
    /// they are read.
    static TEXTS: RefCell<Vec<(String, Rc<LoweredDoc>)>> = const { RefCell::new(Vec::new()) };
}

fn kept(key: &str) -> Option<Rc<LoweredDoc>> {
    TEXTS.with_borrow(|texts| {
        let found = texts.iter().find(|(k, _)| k == key);
        found.map(|(_, ir)| Rc::clone(ir))
    })
}

impl From<'_> {
    /// The Word documents, in the order of the page items that name them. The
    /// story of a placed one is not read ([`Self::in_stories`]).
    pub fn words(&self) -> Answer<Vec<Word>> {
        fn walk(node: &Value, out: &mut Vec<Word>) {
            let labels = node["pluginMetadata"].as_array().into_iter().flatten();
            let own = labels.into_iter().find(|l| l["key"] == LABEL_KEY);
            let label = own.and_then(|l| Label::parse(l["value"].as_str()?));
            if let Some((label, id)) = label.zip(node["id"]["id"].as_str()) {
                out.push(Word {
                    item: node["id"].clone(),
                    document: WordDocument {
                        frame: id.to_string(),
                        stories: label.sections.clone().unwrap_or_default(),
                        label,
                    },
                });
            }
            for child in node["children"].as_array().into_iter().flatten() {
                walk(child, out);
            }
        }
        let [tree] = self.read([Read::Tree])?;
        let mut words = Vec::new();
        for node in tree.as_array().into_iter().flatten() {
            walk(node, &mut words);
        }

        Ok(words)
    }

    /// The Word documents with the stories their text is in: a placed one's
    /// is its frame's own.
    pub fn in_stories(&self, mut words: Vec<Word>) -> Answer<Vec<Word>> {
        let own = |w: &Word| w.label().sections.is_none();
        let frames = words.iter().filter(|w| own(w));
        let frames: Vec<_> = frames
            .filter_map(|w| paged_module_model::item_address(&w.item))
            .map(|frame| (frame, "story".to_string()))
            .collect();
        if frames.is_empty() {
            return Ok(words);
        }
        let [stories] = self.read([Read::Values(frames)])?;
        for (i, word) in words.iter_mut().filter(|w| own(w)).enumerate() {
            let story = stories[i].as_str().map(|s| s.trim_start_matches("story:"));
            word.document.stories = story.into_iter().map(str::to_string).collect();
        }
        Ok(words)
    }

    /// The Word document the frame `frame` names.
    pub fn word(&self, frame: &str) -> Answer<Option<Word>> {
        Ok(self.words()?.into_iter().find(|w| w.frame() == frame))
    }

    /// The Word document an argument names by its address.
    pub fn named(&self, args: &Args) -> Answer<Word> {
        let address = text(args, "document").unwrap_or_default();
        let id = DOC.id(address, "docxDocument");
        let word = match id.and_then(|id| Id::parse("docxDocument", id)) {
            Some(id) => self.word(id.frame)?,
            None => None,
        };
        word.ok_or_else(|| invalid(format!("{address} is not a placed Word document")))
    }

    /// The text of a document's Word file; none when the file is not there.
    pub fn text_of(&self, word: &Word) -> Answer<Option<Rc<LoweredDoc>>> {
        let part = &word.label().part;
        let read_as = (word.label().mid_page_columns, word.document.is_placed());
        let mut docx = None;
        let content = match is_named_by_content(part) {
            true => part.clone(),
            false => match self.part(part)? {
                Some(bytes) => source_name(docx.insert(bytes)),
                None => return Ok(None),
            },
        };
        let key = format!("{content} {read_as:?}");
        if let Some(ir) = kept(&key) {
            return Ok(Some(ir));
        }
        let docx = match docx {
            Some(bytes) => bytes,
            None => match self.part(part)? {
                Some(bytes) => bytes,
                None => return Ok(None),
            },
        };
        let ir = Rc::new(word.session(docx).map_err(failed)?.lowered());
        TEXTS.with_borrow_mut(|texts| {
            texts.truncate(KEPT - 1);
            texts.insert(0, (key, Rc::clone(&ir)));
        });
        Ok(Some(ir))
    }
}

/// The stories the Word documents' texts are in, in order.
pub(crate) fn stories(from: &From) -> Answer<Value> {
    let words = from.in_stories(from.words()?)?.into_iter();
    Ok(json!(words
        .flat_map(|w| w.document.stories)
        .collect::<Vec<_>>()))
}

/// `[{ frame, placed, part, fileName, carriesFonts }]`.
pub(crate) fn documents(from: &From) -> Answer<Value> {
    let rows = from.words()?.into_iter().map(|w| {
        json!({
            "frame": w.frame(),
            "placed": w.document.is_placed(),
            "part": w.label().part,
            "fileName": w.label().file_name,
            "carriesFonts": w.label().carries_fonts.unwrap_or_default(),
        })
    });
    Ok(Value::Array(rows.collect()))
}

/// The text of the Word document on the frame `frame`, whole.
pub(crate) fn lowering(from: &From, args: &Args) -> Answer<Value> {
    let frame = text(args, "frame").unwrap_or_default();
    let word = from.word(frame)?;
    let word = word.ok_or_else(|| unknown(format!("no Word document on frame {frame}")))?;
    let ir = from.text_of(&word)?;
    let ir = ir.ok_or_else(|| unknown("the Word document's parts are missing"))?;
    serde_json::to_value(&*ir).map_err(|e| failed(e.to_string()))
}
