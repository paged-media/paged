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

//! A deck's review comments as the document's comment threads (engine ADR
//! 1055), and back. A comment on a shape is anchored to an address on its
//! page (`shape:<cNvPr id>`), one on the slide to a point of the page. Each
//! keeps what PowerPoint wrote as its source, so a comment nobody changed
//! goes back unchanged.

use std::collections::{BTreeMap, BTreeSet};

use paged_model::{
    Comment as ModelComment, CommentAnchor, CommentThread, Person, SourceBlob, ThreadKind,
};
use paged_scene::Document;
use pptx_core::{Comment, CommentReply};
use pptx_export::native::{self, NShape};
use serde::{Deserialize, Serialize};

use crate::SlideReport;

/// The format a slide comment's source names.
const FORMAT: &str = "pptx";

/// Put the comments of `slides` into `doc`, each author once.
pub(crate) fn put(doc: &mut Document, slides: &[SlideReport]) {
    let mut ids: BTreeSet<String> = BTreeSet::new();
    for slide in slides {
        for c in &slide.comments {
            let id = unique(&mut ids, &c.id);
            let anchor = match c.shape_id {
                Some(shape) => CommentAnchor::Cell {
                    item: slide.page_id.clone(),
                    address: format!("shape:{shape}"),
                },
                None => CommentAnchor::Page {
                    page: slide.page_id.clone(),
                    at: [c.x.unwrap_or(0.0), c.y.unwrap_or(0.0)],
                },
            };
            person(doc, &c.author_id, &c.author, &c.initials);
            let resolved = matches!(c.status.as_deref(), Some("resolved" | "closed"));
            let own = Comment {
                replies: Vec::new(),
                ..c.clone()
            };
            let mut thread = CommentThread {
                id: id.clone(),
                anchor: Some(anchor),
                kind: ThreadKind::Comment,
                comments: vec![ModelComment {
                    resolved,
                    ..comment(
                        &id,
                        None,
                        &own.author_id,
                        &own.author,
                        &own.initials,
                        &own.text,
                    )
                }],
                source: source(&id, &own).into_iter().collect(),
            };
            thread.comments[0].date = c.created.clone();
            for r in &c.replies {
                person(doc, &r.author_id, &r.author, &r.initials);
                let reply = unique(&mut ids, &r.id);
                thread.comments.push(ModelComment {
                    date: r.created.clone(),
                    ..comment(
                        &reply,
                        Some(&id),
                        &r.author_id,
                        &r.author,
                        &r.initials,
                        &r.text,
                    )
                });
                thread.source.extend(source(&reply, r));
            }
            doc.comment_threads.push(thread);
        }
    }
}

/// `id`, or with a number when the document has it already (a legacy
/// comment's index is unique per author and slide only).
fn unique(ids: &mut BTreeSet<String>, id: &str) -> String {
    let mut out = id.to_string();
    let mut n = 1;
    while !ids.insert(out.clone()) {
        n += 1;
        out = format!("{id}-{n}");
    }
    out
}

fn person(doc: &mut Document, id: &str, name: &str, initials: &str) {
    if id.is_empty() || doc.people.iter().any(|p| p.id == id) {
        return;
    }
    doc.people.push(Person {
        id: id.to_string(),
        name: name.to_string(),
        initials: Some(initials.to_string()),
        ..Person::default()
    });
}

fn comment(
    id: &str,
    parent: Option<&str>,
    author_id: &str,
    author: &str,
    initials: &str,
    text: &str,
) -> ModelComment {
    ModelComment {
        id: id.to_string(),
        parent: parent.map(str::to_string),
        author: Some(author.to_string()),
        initials: Some(initials.to_string()),
        text: text.replace("\r\n", "\n").replace('\r', "\n"),
        person: Some(author_id.to_string()).filter(|p| !p.is_empty()),
        ..ModelComment::default()
    }
}

fn source(id: &str, own: &impl Serialize) -> Option<(String, SourceBlob)> {
    let data = serde_json::to_string(own).ok()?;
    let format = FORMAT.to_string();
    Some((id.to_string(), SourceBlob { format, data }))
}

/// The document's comments as a deck holds them, by page id: the threads
/// whose place is on a page (a comment on text has no slide to go on).
pub(crate) fn by_page(doc: &Document) -> BTreeMap<String, Vec<Comment>> {
    let mut out: BTreeMap<String, Vec<Comment>> = BTreeMap::new();
    for thread in &doc.comment_threads {
        let (Some(root), Some(anchor)) = (thread.root(), &thread.anchor) else {
            continue;
        };
        let Some((page, at)) = place(doc, anchor) else {
            continue;
        };
        let own: Option<Comment> = kept(thread, &root.id);
        let base = reply(root, own.as_ref().map(Comment::as_reply));
        let shape = match anchor {
            CommentAnchor::Cell { address, .. } => {
                address.strip_prefix("shape:").and_then(|n| n.parse().ok())
            }
            _ => None,
        };
        let was = own.as_ref().and_then(|k| k.status.clone());
        let over = |s: &Option<String>| matches!(s.as_deref(), Some("resolved" | "closed"));
        let status = match (root.resolved, over(&was)) {
            (true, false) => Some("resolved".to_string()),
            (false, true) => None,
            _ => was,
        };
        let spot = (at != [0.0, 0.0]).then_some(at);
        let (x, y) = match &own {
            Some(k) => (k.x, k.y),
            None => (spot.map(|p| p[0]), spot.map(|p| p[1])),
        };
        out.entry(page).or_default().push(Comment {
            id: base.id,
            author_id: base.author_id,
            author: base.author,
            initials: base.initials,
            created: base.created,
            text: base.text,
            x,
            y,
            shape_id: shape.or(own.as_ref().and_then(|k| k.shape_id)),
            status,
            replies: thread
                .comments
                .iter()
                .filter(|c| c.parent.is_some())
                .map(|c| reply(c, kept::<CommentReply>(thread, &c.id)))
                .collect(),
            legacy: own.as_ref().is_some_and(|k| k.legacy),
            raw: None,
            marker_xml: None,
        });
    }
    out
}

/// What PowerPoint wrote comment `id` of `thread` as, when it came from a
/// deck.
fn kept<T: serde::de::DeserializeOwned>(thread: &CommentThread, id: &str) -> Option<T> {
    let (_, blob) = thread.source.iter().find(|(i, _)| i == id)?;
    (blob.format == FORMAT).then(|| serde_json::from_str(&blob.data).ok())?
}

/// A comment of the document as a deck's; what the document does not say is
/// what the deck said.
fn reply(c: &ModelComment, kept: Option<CommentReply>) -> CommentReply {
    let kept = kept.unwrap_or_default();
    let or = |own: &Option<String>, kept: String| own.clone().unwrap_or(kept);
    let author = or(&c.author, kept.author);
    let initials = match (&c.initials, kept.initials.is_empty()) {
        (Some(i), _) => i.clone(),
        (None, false) => kept.initials,
        (None, true) => initials_of(&author),
    };
    CommentReply {
        // A comment renamed to be unique goes back under its own id.
        id: if kept.id.is_empty() {
            c.id.clone()
        } else {
            kept.id
        },
        author_id: or(&c.person, kept.author_id),
        author,
        initials,
        created: c.date.clone().or(kept.created),
        text: c.text.clone(),
    }
}

/// The initials of a name's first three words.
fn initials_of(name: &str) -> String {
    name.split_whitespace()
        .take(3)
        .filter_map(|w| w.chars().next())
        .flat_map(char::to_uppercase)
        .collect()
}

/// The page an anchor is on, and the point it stands at there.
fn place(doc: &Document, anchor: &CommentAnchor) -> Option<(String, [f64; 2])> {
    let (target, own) = match anchor {
        CommentAnchor::Page { page, at } => return Some((page.clone(), *at)),
        CommentAnchor::Item { item, at } => (item, at.unwrap_or([0.0, 0.0])),
        CommentAnchor::Region { item, rect } => (item, [rect[0], rect[1]]),
        CommentAnchor::Cell { item, .. } => (item, [0.0, 0.0]),
    };
    for parsed in &doc.spreads {
        let spread = &parsed.spread;
        // A slide is a spread of one page.
        let Some(page) = spread.pages.first().and_then(|p| p.self_id.clone()) else {
            continue;
        };
        if spread
            .pages
            .iter()
            .any(|p| p.self_id.as_ref() == Some(target))
        {
            return Some((target.clone(), own));
        }
        let shapes = native::page_shapes(spread);
        if let Some([x, y]) = shapes.iter().find_map(|s| corner(s, target)) {
            return Some((page, [x + own[0], y + own[1]]));
        }
    }
    None
}

/// The top-left corner of item `id` when it is `shape` or in it.
fn corner(shape: &NShape, id: &str) -> Option<[f64; 2]> {
    if shape.group.as_ref().is_some_and(|(g, _)| g == id) {
        let mut corners = Vec::new();
        extent(shape, &mut corners);
        return corners
            .into_iter()
            .reduce(|a, b| [a[0].min(b[0]), a[1].min(b[1])]);
    }
    shape
        .elems
        .iter()
        .find(|e| e.id == id)
        .map(top_left)
        .or_else(|| shape.children.iter().find_map(|c| corner(c, id)))
}

fn extent(shape: &NShape, out: &mut Vec<[f64; 2]>) {
    out.extend(shape.elems.iter().map(top_left));
    for c in &shape.children {
        extent(c, out);
    }
}

fn top_left(e: &native::Elem) -> [f64; 2] {
    let (l, t, r, b) = e.bounds();
    let m = e.transform();
    [(l, t), (r, t), (r, b), (l, b)]
        .into_iter()
        .map(|(x, y)| [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
        .reduce(|a, b| [a[0].min(b[0]), a[1].min(b[1])])
        .unwrap_or_default()
}

/// The comments part a deck opened before the document held them as threads
/// (slide ADR 711) still has.
pub(crate) const OLD_PART: &str = "paged/media.paged.slide/comments/comments.json";

/// Read [`OLD_PART`]: its comments by page id.
pub(crate) fn old(bytes: &[u8]) -> BTreeMap<String, Vec<Comment>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct File {
        by_page: BTreeMap<String, Vec<Comment>>,
    }
    serde_json::from_slice::<File>(bytes)
        .map(|f| f.by_page)
        .unwrap_or_default()
}

trait AsReply {
    fn as_reply(&self) -> CommentReply;
}

impl AsReply for Comment {
    fn as_reply(&self) -> CommentReply {
        CommentReply {
            id: self.id.clone(),
            author_id: self.author_id.clone(),
            author: self.author.clone(),
            initials: self.initials.clone(),
            created: self.created.clone(),
            text: self.text.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slide(page: &str, comments: Vec<Comment>) -> SlideReport {
        SlideReport {
            page_id: page.into(),
            part: "ppt/slides/slide1.xml".into(),
            hidden: false,
            notes: None,
            transition: None,
            timing_xml: None,
            items: Vec::new(),
            comments,
        }
    }

    fn deck_comment(id: &str) -> Comment {
        Comment {
            id: id.into(),
            author_id: "{A}".into(),
            author: "Ada Lovelace".into(),
            initials: "AL".into(),
            created: Some("2026-01-02T03:04:05.000".into()),
            text: "Zeile 1\nZeile 2".into(),
            x: Some(12.5),
            y: Some(40.0),
            shape_id: None,
            status: None,
            replies: vec![CommentReply {
                id: format!("{id}r"),
                author_id: "{B}".into(),
                author: "Grace Hopper".into(),
                initials: "GH".into(),
                created: None,
                text: "ja".into(),
            }],
            legacy: false,
            raw: None,
            marker_xml: None,
        }
    }

    /// What a deck says about its comments comes back from the document.
    #[test]
    fn comments_go_into_the_document_and_back() {
        let resolved = Comment {
            shape_id: Some(7),
            status: Some("resolved".into()),
            ..deck_comment("{2}")
        };
        // Two slides' legacy comments may share an id.
        let slides = [
            slide("p1", vec![deck_comment("{1}"), resolved]),
            slide("p2", vec![deck_comment("{1}")]),
        ];
        let mut doc = Document::default();
        put(&mut doc, &slides);
        assert_eq!(doc.people.len(), 2);
        assert_eq!(doc.comment_threads.len(), 3);
        assert_eq!(doc.comment_threads[2].id, "{1}-2");
        assert!(doc.comment_threads[1].is_resolved());

        doc.spreads = Vec::new();
        let back = by_page(&doc);
        assert!(pptx_core::same_comments(
            &back["p1"][..1],
            &slides[0].comments[..1]
        ));
        assert!(pptx_core::same_comments(&back["p2"], &slides[1].comments));
        // A shape's comment is addressed on its page, which is gone here.
        assert_eq!(back["p1"].len(), 1);
    }

    #[test]
    fn a_comment_made_in_the_document_gets_what_a_deck_needs() {
        let mut doc = Document::default();
        doc.comment_threads.push(CommentThread {
            id: "1".into(),
            anchor: Some(CommentAnchor::Page {
                page: "p1".into(),
                at: [3.0, 4.0],
            }),
            comments: vec![ModelComment {
                id: "1".into(),
                author: Some("Ada Byron King Lovelace".into()),
                text: "neu".into(),
                resolved: true,
                ..ModelComment::default()
            }],
            ..CommentThread::default()
        });
        let back = by_page(&doc);
        let c = &back["p1"][0];
        assert_eq!((c.x, c.y), (Some(3.0), Some(4.0)));
        assert_eq!(c.initials, "ABK");
        assert_eq!(c.status.as_deref(), Some("resolved"));
    }
}
