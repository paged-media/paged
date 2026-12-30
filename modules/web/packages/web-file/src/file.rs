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

//! HTML files: one as a document of its own, one in a frame.
//!
//! Both make what the editor's importer makes of the file: a web frame whose
//! label holds the source, what would run taken out. The files the HTML
//! names beside it go into the document's container, where a source's files
//! are; nothing is fetched.

use std::collections::HashSet;

use bytes::Bytes;
use paged_canvas::blank::PageSetup;
use paged_canvas::channel::PROTOCOL_VERSION;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_loss::{LossEntry, LossSeverity};
use paged_wire::{ElementId, Mutation};
use web_render::break_rules::scan_stylesheet;
use web_render::fit::{content_bottom_pt, PT_PER_PX};
use web_render::import_html::source_from_bytes;
use web_render::source::{Overflow, Recipient, Source};

use crate::draw::Inputs;
use crate::named::named;
use crate::source::{kind, part, web_frames, LABEL, PARTS};
use crate::Beside;

/// An A4 sheet, which a file without an `@page` size is laid out on, and the
/// margin of one without an `@page` margin.
const SHEET_PT: [f32; 2] = [595.276, 841.89];
const MARGIN_PT: f32 = 36.0;

/// The most pages a file opens as.
const MAX_PAGES: usize = 1000;

/// A document made of a file.
#[derive(Debug)]
pub struct Opened {
    /// Its `.paged` container.
    pub paged: Vec<u8>,
    /// What the file held that the document does not.
    pub lost: Vec<LossEntry>,
}

/// A file ready to go into a frame.
#[derive(Debug)]
pub struct Placing {
    /// Files for the document's container, by part path.
    pub parts: Vec<(String, Vec<u8>)>,
    /// The step that makes the frame hold the HTML.
    pub mutation: Mutation,
    /// What the file held that the document does not.
    pub lost: Vec<LossEntry>,
}

/// A file read: its source, the files it names, and what is left out.
struct Read {
    source: Source,
    files: Vec<(String, Bytes)>,
    lost: Vec<LossEntry>,
}

fn read(bytes: &[u8], beside: Beside) -> Read {
    let (source, removed) = source_from_bytes(bytes);
    let html = source.compose(&source.html, &source.css);
    let named = named(&html, |key| beside(key).map(Bytes::from));
    let removed = removed.into_iter().map(|what| {
        let message = format!("taken out: {what}");
        LossEntry::new("html.removed", LossSeverity::Dropped, message)
    });
    let missing = named.missing.into_iter().map(|file| {
        let message = format!("“{file}” is not beside the file: it is not shown");
        LossEntry::new("html.file.missing", LossSeverity::Dropped, message)
    });
    Read {
        lost: removed.chain(missing).collect(),
        files: named.files,
        source,
    }
}

fn resource(key: &str) -> String {
    format!("{PARTS}resources/{key}")
}

/// The label of `source` on `frame`, and the part it points at.
fn label(source: &Source, frame: &ElementId) -> (Mutation, Option<(String, Vec<u8>)>) {
    let stored = source.store();
    let set = Mutation::SetPluginMetadata {
        element_id: frame.clone(),
        key: LABEL.into(),
        value: Some(stored.label.to_string()),
        caller: None,
    };
    let part = stored.part.map(|(at, text)| {
        let path = format!("{PARTS}{}", at.part_path());
        (path, text.into_bytes())
    });
    (set, part)
}

/// The step that puts the HTML file `bytes` into `frame`, whose content it
/// replaces where the frame held HTML before.
pub fn place(model: &CanvasModel, frame: &ElementId, bytes: &[u8], beside: Beside) -> Placing {
    let mut read = read(bytes, beside);
    // A file another frame's HTML shows under the same name stays that
    // frame's.
    let (others, _) = web_frames(model);
    let mut shared = HashSet::new();
    for other in others.iter().filter(|f| f.id != *frame) {
        let html = other.source.compose(&other.source.html, &other.source.css);
        let files = named(&html, |key| {
            part(model, &format!("resources/{key}")).map(Bytes::from)
        });
        shared.extend(files.files.into_iter().map(|(key, _)| key));
    }
    let mut parts = Vec::new();
    for (key, bytes) in read.files {
        let path = resource(&key);
        match model.get_paged_part(&path) {
            Some(held) if held[..] == bytes[..] => {}
            Some(_) if shared.contains(&key) => {
                let message = format!(
                    "“{key}”: another web frame shows a file of this name with other content, \
                     which is shown here too"
                );
                let loss = LossEntry::new("html.file.shared", LossSeverity::Approximated, message);
                read.lost.push(loss);
            }
            _ => parts.push((path, bytes.into())),
        }
    }
    let (mutation, source) = label(&read.source, frame);
    parts.extend(source);
    Placing {
        parts,
        mutation,
        lost: read.lost,
    }
}

/// The sheet a source is laid out on, and its margin, in points.
fn sheet(source: &Source) -> ([f32; 2], f32) {
    let page = scan_stylesheet(&source.css).page;
    let size = page
        .size_px
        .map(|size| size.map(|px| px * PT_PER_PX as f32));
    // The engine keeps a declared margin inside the frame, whose page box it
    // is.
    let margin = if page.declares_margin { 0.0 } else { MARGIN_PT };
    let [w, h] = size.unwrap_or(SHEET_PT);
    ([w, h], margin.min(w / 4.0).min(h / 4.0))
}

/// The HTML file `bytes` as a document of its own: pages of the size its
/// `@page` rule says, else A4, and as many as the content takes, one web
/// frame threaded through them. `opts` has the faces it is laid out in.
pub fn open(bytes: &[u8], beside: Beside, opts: &CanvasOptions) -> Result<Opened, String> {
    let read = read(bytes, beside);
    let mut pages = 1;
    let model = loop {
        let model = document(&read, pages, opts)?;
        let mut frames = web_frames(&model).0;
        // A clipped frame does not say that more is left.
        frames
            .iter_mut()
            .for_each(|f| f.source.overflow = Overflow::Thread);
        let drawn = Inputs::of(&model, &frames).draw();
        if drawn.overset && pages < MAX_PAGES {
            pages = (pages * 2).min(MAX_PAGES);
            continue;
        }
        let height = f64::from(sheet(&read.source).0[1]);
        let shows = |f: &crate::DrawnFrame| content_bottom_pt(&f.content.layer, height) > 0.0;
        let used = drawn.frames.iter().rposition(shows).map_or(1, |i| i + 1);
        break match used < pages {
            true => document(&read, used, opts)?,
            false => model,
        };
    };
    let paged = model.export_paged(PROTOCOL_VERSION.0);
    Ok(Opened {
        paged: paged.map_err(|e| e.to_string())?,
        lost: read.lost,
    })
}

fn document(read: &Read, pages: usize, opts: &CanvasOptions) -> Result<CanvasModel, String> {
    let ([w, h], margin) = sheet(&read.source);
    let setup = PageSetup {
        margins: Some([margin; 4]),
        ..PageSetup::default()
    };
    let opts = CanvasOptions {
        fonts: opts.fonts.clone(),
        font_registry: opts.font_registry.clone(),
        asset_source: opts.asset_source.clone(),
        ..CanvasOptions::default()
    };
    let mut model = CanvasModel::new_document("html", (w, h), (pages as u32, false), &setup, opts)
        .map_err(|e| e.to_string())?;
    let frames = model
        .page_ids()
        .cloned()
        .map(|page_id| Mutation::InsertFrame {
            page_id,
            bounds: (margin, margin, h - margin, w - margin),
        });
    let batch = Mutation::Batch {
        ops: frames.collect(),
        label: None,
    };
    let made = model.apply_mutation(&batch).map_err(|e| format!("{e:?}"))?;
    let mut ids = made.minted.into_iter().map(|m| m.element);
    let first = ids.next().ok_or("no frame was made")?;
    let rest: Vec<Recipient> = ids
        .map(|id| Recipient {
            kind: kind(&id),
            id: id.raw_id().into(),
            flow: None,
        })
        .collect();
    let mut source = read.source.clone();
    if !rest.is_empty() {
        source.overflow = Overflow::Thread;
        source.flow = Some(rest);
    }
    let (set, part) = label(&source, &first);
    let files = read.files.iter().map(|(k, b)| (resource(k), b.to_vec()));
    for (path, bytes) in files.chain(part) {
        model.set_paged_part_as(None, path, bytes)?;
    }
    model.apply_mutation(&set).map_err(|e| format!("{e:?}"))?;
    Ok(model)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::WebFrame;

    fn opened(html: &str) -> (CanvasModel, WebFrame, Vec<LossEntry>) {
        let beside = |path: &str| (path == "a.png").then(|| b"picture".to_vec());
        let out = open(html.as_bytes(), &beside, &CanvasOptions::default()).unwrap();
        let model = CanvasModel::load("doc", &out.paged, CanvasOptions::default()).unwrap();
        let (mut frames, unreadable) = web_frames(&model);
        assert_eq!((frames.len(), unreadable.len()), (1, 0));
        let frame = frames.remove(0);
        (model, frame, out.lost)
    }

    #[test]
    fn a_page_of_html_is_one_page_with_the_source_the_editor_reads() {
        let html = "<html><head><style>p { color: red }</style><script>x()</script></head>\
            <body><p>One</p><img src=\"a.png\"><img src=\"b.png\"></body></html>";
        let (model, frame, lost) = opened(html);
        assert_eq!(model.pages()[0].size_pt, SHEET_PT);
        assert_eq!(frame.source.css, "p { color: red }");
        assert!(frame.source.flow.is_none());
        assert_eq!(
            model.get_paged_part(&resource("a.png")).as_deref(),
            Some(&b"picture"[..])
        );
        assert_eq!(lost.len(), 1, "{lost:?}");
        assert!(lost[0].message.contains("b.png"), "{lost:?}");
    }

    #[test]
    fn long_html_is_threaded_through_pages_of_its_size() {
        let paragraphs = "<p>A line of the file</p>".repeat(60);
        let html = format!("<style>@page {{ size: A5; margin: 10mm }}</style>{paragraphs}");
        let (model, frame, _) = opened(&html);
        let [w, h] = model.pages()[0].size_pt;
        assert!(
            (w - 419.5).abs() < 0.1 && (h - 595.3).abs() < 0.1,
            "{w} x {h}"
        );
        let pages = model.pages().len();
        assert!(pages > 2, "{pages}");
        assert_eq!(frame.source.flow.map(|f| f.len()), Some(pages - 1));
        let drawn = Inputs::read(&model).draw();
        assert!(!drawn.overset, "{:?}", drawn.problems);
        assert_eq!(drawn.frames.len(), pages);
        let shown = |f: &crate::DrawnFrame| content_bottom_pt(&f.content.layer, 1e6) > 0.0;
        assert!(drawn.frames.iter().all(shown));
    }

    #[test]
    fn a_placed_file_keeps_the_files_other_frames_show() {
        let (model, frame, _) = opened("<img src=\"a.png\">");
        let other = ElementId::Rectangle("other".into());
        let html = b"<img src=\"a.png\"><img src=\"c.png\">";
        let beside = |_: &str| Some(b"another".to_vec());
        let placing = place(&model, &other, html, &beside);
        let paths: Vec<&str> = placing.parts.iter().map(|(p, _)| &**p).collect();
        assert_eq!(paths, [resource("c.png")]);
        assert_eq!(placing.lost[0].code, "html.file.shared");
        assert!(placing.lost[0].message.contains("a.png"));
        // The frame's own is replaced.
        let placing = place(&model, &frame.id, html, &beside);
        assert_eq!(placing.parts.len(), 2);
    }
}
