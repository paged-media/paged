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

//! A PDF (or an Illustrator file, through the PDF it carries) as a whole
//! Paged document (publish ADR 661): the one way in for every surface. What
//! it gives is a `.paged` container, with the PDF's review comments in it.
//!
//! The container depends on the file alone. Fonts are named as the PDF names
//! them and are not in it: a PDF carries subsets, which cannot set the text
//! an edit adds.

use serde::{Deserialize, Serialize};

use crate::losses::entry;
use crate::reconstruct::{self, FontBook, Reading, Recipe};
use crate::vectors::ir::{Loss, PageInfo};
use crate::{comments, pictures, vectors, Error};

/// How the pages arrive.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum As {
    /// Live text, pictures and drawing.
    #[default]
    Editable,
    /// Every page the PDF's own, as a picture.
    Pictures,
}

/// How a PDF is opened.
#[derive(Debug, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenAs {
    pub pages: As,
    /// Read only the first ones.
    pub max_pages: Option<usize>,
    /// Bring the review comments.
    pub comments: bool,
}

impl Default for OpenAs {
    fn default() -> Self {
        OpenAs {
            pages: As::Editable,
            max_pages: None,
            comments: true,
        }
    }
}

/// The document a PDF became.
pub struct Opened {
    /// The `.paged` container.
    pub paged: Vec<u8>,
    pub report: Report,
}

/// What became of the PDF.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub pages: As,
    /// Pages of the document.
    pub page_count: usize,
    /// Pages of the PDF.
    pub source_page_count: usize,
    /// Comment threads that came with it.
    pub threads: usize,
    pub losses: Vec<Loss>,
}

impl Report {
    /// The losses as lines to read.
    pub fn lines(&self) -> impl Iterator<Item = String> + '_ {
        self.losses.iter().map(|l| {
            let times = match l.count {
                1 => String::new(),
                n => format!(" ({n} times)"),
            };
            // An annotation is named by its type and its pages.
            if l.pages.is_empty() {
                return format!("{}{times}", l.message);
            }
            let pages: Vec<String> = l.pages.iter().map(|p| (p + 1).to_string()).collect();
            format!(
                "{} on page {}: {}{times}",
                l.code,
                pages.join(", "),
                l.message
            )
        })
    }
}

/// Open the PDF `bytes` as the document `name`.
pub fn open(bytes: &[u8], name: &str, how: OpenAs) -> Result<Opened, Error> {
    let mut opening = Opening::begin(bytes, name, how)?;
    while opening.step() {}
    opening.finish()
}

/// A PDF being opened, a page at a time.
pub struct Opening {
    bytes: Vec<u8>,
    name: String,
    how: OpenAs,
    /// The PDF's pages, as many as are read.
    pages: Vec<PageInfo>,
    source_page_count: usize,
    /// `None` where the pages stay pictures.
    reading: Option<Reading>,
}

impl Opening {
    pub fn begin(bytes: &[u8], name: &str, how: OpenAs) -> Result<Opening, Error> {
        let mut pages = vectors::inspect(bytes)?.pages;
        let source_page_count = pages.len();
        if pages.is_empty() {
            return Err(Error::Build("the PDF has no pages".into()));
        }
        pages.truncate(how.max_pages.unwrap_or(usize::MAX).max(1));
        let recipe = Recipe {
            name: Some(name.to_string()),
            pages: Some([1, pages.len()]),
            ..Recipe::default()
        };
        let reading = match how.pages {
            As::Editable => Some(Reading::begin(bytes, recipe)?),
            As::Pictures => None,
        };
        Ok(Opening {
            bytes: bytes.to_vec(),
            name: name.to_string(),
            how,
            pages,
            source_page_count,
            reading,
        })
    }

    /// How many pages are left to read.
    pub fn left(&self) -> usize {
        self.reading.as_ref().map_or(0, Reading::left)
    }

    /// Read the next page; `false` when there is none.
    pub fn step(&mut self) -> bool {
        self.reading.as_mut().is_some_and(Reading::step)
    }

    pub fn finish(self) -> Result<Opened, Error> {
        let mut losses = Vec::new();
        // Where each document page starts on its PDF page: `[page (1-based),
        // x, width]`.
        let mut places: Vec<[f32; 3]> = Vec::new();
        let mut doc = match self.reading {
            Some(reading) => {
                let reconstruct::Reconstruction { document, report } =
                    reading.finish(&FontBook::default())?;
                let read = report.losses.iter();
                losses.extend(read.map(|(code, n)| entry(code, *n as usize)));
                places = report.page_map;
                document
            }
            None => {
                let sizes = self.pages.iter().enumerate();
                places.extend(sizes.map(|(i, p)| [(i + 1) as f32, 0.0, p.width_pt]));
                pictures::document(&self.bytes, &self.pages)
            }
        };
        doc.designmap.document_name = Some(self.name.clone());
        let spreads = doc.spreads.iter().flat_map(|s| &s.spread.pages);
        let ids: Vec<String> = spreads.filter_map(|p| p.self_id.clone()).collect();
        let left_out = self.source_page_count - self.pages.len();
        if left_out > 0 {
            losses.push(entry("page.limit", left_out));
        }
        let mut threads = 0;
        if self.how.comments {
            let (came, lost) = comments::put(&mut doc, &self.bytes, |pdf, [x, y]| {
                let here = places.iter().zip(&ids).find(|([page, from, width], _)| {
                    let on = f64::from(*from)..f64::from(from + width);
                    *page as usize == pdf + 1 && on.contains(&x)
                });
                here.map(|([_, from, _], id)| (id.clone(), [x - f64::from(*from), y]))
            });
            threads = came;
            losses.extend(lost);
        }
        let size = &self.pages[0];
        let paged =
            paged_store::package::wrap_document(&doc, &self.name, size.width_pt, size.height_pt)
                .map_err(Error::Pgm)?;
        Ok(Opened {
            paged,
            report: Report {
                pages: self.how.pages,
                page_count: ids.len(),
                source_page_count: self.source_page_count,
                threads,
                losses,
            },
        })
    }
}
