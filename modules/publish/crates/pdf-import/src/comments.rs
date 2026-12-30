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

//! A PDF's review comments as the document's comment threads (engine ADR
//! 1055). Each author is a person once; each comment keeps the annotation it
//! was read from, so an export writes an untouched one back as it was.

use paged_model::{CommentAnchor, CommentThread, Person, SourceBlob};
use paged_pdf_annots::{read_pdf_comments_with, ImportedAnchor, PageBox, ReadOptions};
use paged_scene::Document;

use crate::losses::entry;
use crate::vectors::ir::Loss;

/// Read the comments of the PDF `bytes` into `doc`. `place` gives a point of
/// a PDF page (0-based) as a page of the document and a point on it. Answers
/// how many threads came, and what did not.
pub(crate) fn put(
    doc: &mut Document,
    bytes: &[u8],
    place: impl Fn(usize, [f64; 2]) -> Option<(String, [f64; 2])>,
) -> (usize, Vec<Loss>) {
    // The document's pages are the PDF's crop boxes.
    let page_box = PageBox::Crop;
    let Ok(read) = read_pdf_comments_with(bytes, &ReadOptions { page_box }) else {
        return (0, Vec::new());
    };
    let mut losses = read.losses;
    let (mut regions, mut homeless, mut threads) = (0, 0, 0);
    for t in read.threads {
        let at = match t.anchor {
            ImportedAnchor::Point { at } => at,
            ImportedAnchor::Region { rect: [x, y, ..] } => {
                regions += 1;
                [x, y]
            }
        };
        let Some((page, at)) = place(t.page_index, at) else {
            homeless += 1;
            continue;
        };
        let mut comments = t.comments;
        for c in &mut comments {
            let Some(name) = c.author.clone().filter(|n| !n.is_empty()) else {
                continue;
            };
            let id = format!("pdf-author:{name}");
            c.initials = Some(initials(&name));
            if !doc.people.iter().any(|p| p.id == id) {
                doc.people.push(Person {
                    id: id.clone(),
                    initials: c.initials.clone(),
                    name,
                    ..Person::default()
                });
            }
            c.person = Some(id);
        }
        doc.comment_threads.push(CommentThread {
            id: t.id,
            anchor: Some(CommentAnchor::Page { page, at }),
            kind: t.kind,
            comments,
            source: one_per_comment(t.source),
        });
        threads += 1;
    }
    for (code, n) in [
        ("comment.region", regions),
        ("comment.page_left_out", homeless),
    ] {
        if n > 0 {
            losses.push(entry(code, n));
        }
    }
    (threads, losses)
}

/// A comment's annotation and the state annotations that name it, one
/// dictionary per line, the annotation itself first.
fn one_per_comment(source: Vec<(String, SourceBlob)>) -> Vec<(String, SourceBlob)> {
    let mut out: Vec<(String, SourceBlob)> = Vec::new();
    for (id, blob) in source {
        match out.iter_mut().find(|(known, _)| *known == id) {
            Some((_, first)) => {
                first.data.push('\n');
                first.data.push_str(&blob.data);
            }
            None => out.push((id, blob)),
        }
    }
    out
}

/// The initials of a name's first three words.
fn initials(name: &str) -> String {
    let firsts = name.split_whitespace().take(3);
    firsts
        .filter_map(|w| w.chars().next())
        .flat_map(char::to_uppercase)
        .collect()
}
